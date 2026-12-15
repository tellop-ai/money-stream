/**
 * What a stream has unlocked at a moment: the same sums as the `stream`
 * contract (`contracts/stream/src/lib.rs`), so the page's live counter needs
 * no reading of its own. The page reads a stream once, then works the counter
 * out each second from the stream's start, length and total.
 *
 * Amounts are whole stroops in a `bigint`. `at` is the network's clock in
 * seconds. Set it by the `now` that `readWalletStreams` answers, not by the
 * device's clock alone: see {@link networkSeconds}.
 *
 * Nothing here reaches the network.
 */

import type { Stream } from '../stellar/stream.ts';

/**
 * Where a stream stands at a moment:
 *
 *  - `running`: it still unlocks; its sender may stop it;
 *  - `ended`: its whole length has passed and the receiver has not taken it all;
 *  - `stopped`: its sender stopped it and the receiver has not taken their part;
 *  - `emptied`: it holds nothing more: every part is taken or returned.
 */
export type StreamStanding = 'running' | 'ended' | 'stopped' | 'emptied';

/** How many of the stream's seconds have passed at `at`: never below zero, never above its length. */
export function secondsPassed(stream: Stream, at: number): number {
  const passed = Math.floor(at) - stream.started;
  if (!(passed > 0)) return 0;
  return passed < stream.seconds ? passed : stream.seconds;
}

/**
 * How much of the stream is the receiver's at `at`, taken or not: total ×
 * seconds passed ÷ length, rounded down. A stopped stream unlocks nothing
 * more: the receiver's part is the total less what returned to the sender.
 */
export function unlockedAt(stream: Stream, at: number): bigint {
  if (stream.stopped) return stream.total - stream.returned;
  const passed = BigInt(secondsPassed(stream, at));
  const length = BigInt(stream.seconds);
  // The contract's own two parts, whole lengths first: the same number as the one-line sum.
  return (stream.total / length) * passed + ((stream.total % length) * passed) / length;
}

/** What the receiver could take at `at`: what has unlocked, less what they took. Zero means a take would be refused. */
export function readyAt(stream: Stream, at: number): bigint {
  const ready = unlockedAt(stream, at) - stream.taken;
  return ready > BigInt(0) ? ready : BigInt(0);
}

/** How many seconds the stream still runs at `at`: zero once it has ended or was stopped. */
export function secondsLeft(stream: Stream, at: number): number {
  return stream.stopped ? 0 : stream.seconds - secondsPassed(stream, at);
}

/** Where the stream stands at `at`. Its sender may stop it only while it is `running`. */
export function standingAt(stream: Stream, at: number): StreamStanding {
  if (stream.taken + stream.returned === stream.total) return 'emptied';
  if (stream.stopped) return 'stopped';
  return secondsPassed(stream, at) === stream.seconds ? 'ended' : 'running';
}

/**
 * The network's clock, in whole seconds, at the device's time `deviceMs`
 * (`Date.now()`). `readAt` is the network's `now` from a reading and the
 * device's time when that answer came: the network's clock is taken to run on
 * from there at the device's pace, so a device clock that is set wrong does not
 * move the counter.
 */
export function networkSeconds(readAt: { readonly now: number; readonly deviceMs: number }, deviceMs: number): number {
  return readAt.now + Math.floor((deviceMs - readAt.deviceMs) / 1000);
}
