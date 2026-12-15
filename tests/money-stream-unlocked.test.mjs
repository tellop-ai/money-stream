/**
 * The counter's sums (`lib/money-stream/unlocked.ts`), held to the contract's
 * own (`contracts/stream/src/lib.rs`): the page works out what a stream has
 * unlocked each second without asking the network, so the two must agree to
 * the last stroop.
 *
 * Held here, with the same numbers as the contract's tests: a stream unlocks
 * evenly and rounds down; the whole total is unlocked exactly at the end, one
 * second before it is not, and no more comes after it; the two-part sum equals
 * total × seconds passed ÷ length for small and very large totals; a stopped
 * stream unlocks nothing more; what is ready is never below zero; where a
 * stream stands changes exactly on its last second; and the counter follows
 * the network's clock, not a device clock that is set wrong.
 *
 * Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { networkSeconds, readyAt, secondsLeft, secondsPassed, standingAt, unlockedAt } from '../lib/money-stream/unlocked.ts';
import { LONGEST_SECONDS } from '../lib/stellar/stream.ts';
import { FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

/** The second every stream here starts at, as in the contract's tests. */
const START = 1_800_000_000;
/** One test XLM, in stroops. */
const XLM = BigInt(10_000_000);
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A running stream of `total` stroops over `seconds`, nothing taken; `changes` replaces fields. */
function stream(total, seconds, changes = {}) {
  return {
    number: 1,
    sender: WALLET.publicKey(),
    receiver: FRIEND.publicKey(),
    total: BigInt(total),
    started: START,
    seconds,
    taken: BigInt(0),
    stopped: false,
    returned: BigInt(0),
    ...changes,
  };
}

test('a stream unlocks evenly, second by second, and each sum rounds down', () => {
  const hour = stream(BigInt(60) * XLM, HOUR);
  assert.equal(unlockedAt(hour, START), BigInt(0));
  assert.equal(unlockedAt(hour, START + 1), BigInt(166_666), 'one second of sixty test XLM an hour');
  assert.equal(unlockedAt(hour, START + 15 * MINUTE), BigInt(15) * XLM);
  assert.equal(unlockedAt(hour, START + 15 * MINUTE + 1), BigInt(15) * XLM + BigInt(166_666));
  assert.equal(unlockedAt(hour, START + 45 * MINUTE), BigInt(45) * XLM);

  // Ten stroops over three seconds: 3.33 a second.
  const thirds = stream(10, 3);
  assert.deepEqual([0, 1, 2, 3].map((passed) => unlockedAt(thirds, START + passed)), [0, 3, 6, 10].map(BigInt));

  // Two stroops over a minute: nothing for 29 seconds, one from second 30, both at the end.
  const slow = stream(2, MINUTE);
  assert.deepEqual([29, 30, 59, 60].map((passed) => unlockedAt(slow, START + passed)), [0, 1, 1, 2].map(BigInt));
});

test('the whole total is unlocked exactly at the end, not one second before, and no more after it', () => {
  const total = BigInt(7) * XLM + BigInt(3);
  const hour = stream(total, HOUR);
  assert.equal(unlockedAt(hour, START + HOUR - 1), (total * BigInt(HOUR - 1)) / BigInt(HOUR));
  assert.ok(unlockedAt(hour, START + HOUR - 1) < total);
  assert.equal(unlockedAt(hour, START + HOUR), total);
  assert.equal(unlockedAt(hour, START + HOUR + 1), total);
  assert.equal(unlockedAt(hour, START + 400 * DAY), total);
  // Before the start, as a device clock that runs behind would have it, nothing has unlocked.
  assert.equal(unlockedAt(hour, START - 1), BigInt(0));
  assert.equal(unlockedAt(hour, 0), BigInt(0));
});

test('the two-part sum equals total × seconds passed ÷ length, for small and very large totals', () => {
  const cases = [
    [BigInt(1), 7],
    [BigInt(999_999_999), 13],
    [BigInt('123456789012'), 86_399],
    [BigInt(7) * XLM, HOUR],
    [BigInt(5), LONGEST_SECONDS],
    [XLM, 1],
    // The most test XLM one wallet can hold, and the largest number the contract counts in.
    [BigInt('9223372036854775807'), LONGEST_SECONDS],
    [BigInt('170141183460469231731687303715884105727'), LONGEST_SECONDS],
  ];
  for (const [total, seconds] of cases) {
    const one = stream(total, seconds);
    for (const passed of [0, 1, Math.floor(seconds / 3), Math.floor(seconds / 2), seconds - 1, seconds, seconds + 5]) {
      const counted = passed < seconds ? passed : seconds;
      const plain = (total * BigInt(counted)) / BigInt(seconds);
      assert.equal(unlockedAt(one, START + passed), plain, `${total} over ${seconds}, ${passed} passed`);
    }
  }
});

test('a moment between two seconds counts as the second before it', () => {
  const hour = stream(BigInt(60) * XLM, HOUR);
  assert.equal(secondsPassed(hour, START + 1.999), 1);
  assert.equal(unlockedAt(hour, START + 1.999), unlockedAt(hour, START + 1));
  assert.equal(secondsPassed(hour, START - 0.5), 0);
  assert.equal(secondsPassed(hour, Number.NaN), 0);
});

test('a stopped stream unlocks nothing more: the receiver’s part is the total less what returned', () => {
  // Stopped after twenty minutes of an hour: forty test XLM returned, twenty stay for the receiver.
  const stopped = stream(BigInt(60) * XLM, HOUR, { stopped: true, returned: BigInt(40) * XLM });
  for (const passed of [0, 20 * MINUTE, HOUR, 400 * DAY]) {
    assert.equal(unlockedAt(stopped, START + passed), BigInt(20) * XLM, `${passed} seconds after the start`);
  }
  assert.equal(secondsLeft(stopped, START + 20 * MINUTE), 0);
  assert.equal(readyAt(stopped, START + HOUR), BigInt(20) * XLM);
  assert.equal(readyAt({ ...stopped, taken: BigInt(5) * XLM }, START + HOUR), BigInt(15) * XLM);
  assert.equal(readyAt({ ...stopped, taken: BigInt(20) * XLM }, START + HOUR), BigInt(0));
});

test('what is ready is what has unlocked less what was taken, and never below zero', () => {
  const hour = stream(BigInt(60) * XLM, HOUR, { taken: BigInt(15) * XLM });
  assert.equal(readyAt(hour, START + 15 * MINUTE), BigInt(0));
  assert.equal(readyAt(hour, START + 15 * MINUTE + 1), BigInt(166_666));
  assert.equal(readyAt(hour, START + HOUR), BigInt(45) * XLM);
  // A clock that runs behind the last take shows nothing ready, never a minus.
  assert.equal(readyAt(hour, START + 10 * MINUTE), BigInt(0));
  assert.equal(readyAt(hour, START - DAY), BigInt(0));
});

test('where a stream stands changes exactly on its last second', () => {
  const hour = stream(BigInt(60) * XLM, HOUR);
  assert.equal(standingAt(hour, START), 'running');
  assert.equal(standingAt(hour, START + HOUR - 1), 'running');
  assert.equal(secondsLeft(hour, START + HOUR - 1), 1);
  assert.equal(standingAt(hour, START + HOUR), 'ended');
  assert.equal(secondsLeft(hour, START + HOUR), 0);
  assert.equal(standingAt(hour, START + HOUR + 1), 'ended');
  assert.equal(secondsLeft(hour, START), HOUR);

  // Taken to the last stroop, it holds nothing more; one stroop short, it has only ended.
  const all = BigInt(60) * XLM;
  assert.equal(standingAt({ ...hour, taken: all }, START + HOUR), 'emptied');
  assert.equal(standingAt({ ...hour, taken: all - BigInt(1) }, START + HOUR), 'ended');

  // Stopped with the receiver's part still inside, then with that part taken, then stopped in its opening second.
  const stopped = { ...hour, stopped: true, returned: BigInt(40) * XLM };
  assert.equal(standingAt(stopped, START + 30 * MINUTE), 'stopped');
  assert.equal(standingAt({ ...stopped, taken: BigInt(20) * XLM - BigInt(1) }, START + 2 * HOUR), 'stopped');
  assert.equal(standingAt({ ...stopped, taken: BigInt(20) * XLM }, START + 2 * HOUR), 'emptied');
  assert.equal(standingAt({ ...hour, stopped: true, returned: all }, START), 'emptied');
});

test('the counter follows the network’s clock from a reading, whatever the device’s clock says', () => {
  // The answer came when the device read 12:00:00.250; the network's clock read START + 100.
  for (const deviceMs of [1_900_000_000_250, 250, 4_000_000_000_250]) {
    const readAt = { now: START + 100, deviceMs };
    assert.equal(networkSeconds(readAt, deviceMs), START + 100);
    assert.equal(networkSeconds(readAt, deviceMs + 999), START + 100);
    assert.equal(networkSeconds(readAt, deviceMs + 1_000), START + 101);
    assert.equal(networkSeconds(readAt, deviceMs + 60_000), START + 160);
  }
  const hour = stream(BigInt(60) * XLM, HOUR);
  const readAt = { now: START + 15 * MINUTE, deviceMs: 5_000 };
  assert.equal(unlockedAt(hour, networkSeconds(readAt, 5_000 + 1_000)), BigInt(15) * XLM + BigInt(166_666));
});
