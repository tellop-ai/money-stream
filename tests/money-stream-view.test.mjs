/**
 * What the Money Stream page decides to show (`app/stream-view.ts`) and its
 * example stream (`lib/money-stream/example.ts`), checked without a page.
 *
 * Held here: the contract's five states; a stream's figures on its first
 * second, its last second and one on each side, and for a stopped and an
 * emptied stream; who may press "Take what is ready" and "Stop"; the counter's
 * seven fixed decimals in English and in Turkish; lengths of time in words;
 * each of the contract's refusals (900 to 907, and the test money's 10) in its
 * own words in both languages; the open form's own refusals on each limit and
 * one on each side; and the example, which never ends and never shows less
 * unlocked than taken.
 *
 * Words are found through the real tables and the page's own functions, in a
 * language each check names itself. Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { problemWords } from '../app/stellar-problems.ts';
import {
  LENGTH_UNITS,
  checkOpenForm,
  contractView,
  counterNumber,
  counterParts,
  lengthProblemWords,
  lengthWords,
  receiverProblemWords,
  refusalWords,
  roleIn,
  shortAddress,
  standingNote,
  standingWords,
  streamFigures,
  takenPercent,
  testXlmWords,
  totalProblemWords,
  unitWords,
  readStreamNumber,
} from '../app/stream-view.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { EXAMPLE_HEAD_START, EXAMPLE_STREAM, exampleAt } from '../lib/money-stream/example.ts';
import { readyAt, standingAt, unlockedAt } from '../lib/money-stream/unlocked.ts';
import { LONGEST_SECONDS, STREAM_REFUSALS } from '../lib/stellar/stream.ts';
import { BENEFICIARY, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const BOTH = ['en', 'tr'];
const START = 1_800_000_000;
const XLM = BigInt(10_000_000);
const HOUR = 3_600;
const SENDER = WALLET.publicKey();
const RECEIVER = FRIEND.publicKey();
const STRANGER = BENEFICIARY.publicKey();

/** A running stream of 36 test XLM over one hour, nothing taken; `changes` replaces fields. */
function stream(changes = {}) {
  return { number: 7, sender: SENDER, receiver: RECEIVER, total: BigInt(36) * XLM, started: START, seconds: HOUR, taken: BigInt(0), stopped: false, returned: BigInt(0), ...changes };
}

test('the contract is not published, being read, working, cleared or in trouble', () => {
  assert.deepEqual(contractView(null, null), { kind: 'not-published' });
  // Before publishing, nothing is read, so an answer that somehow came is not looked at.
  assert.deepEqual(contractView(null, { ok: true, count: 3 }), { kind: 'not-published' });
  assert.deepEqual(contractView('C', null), { kind: 'reading' });
  assert.deepEqual(contractView('C', { ok: true, count: 0 }), { kind: 'working', count: 0 });
  assert.deepEqual(contractView('C', { ok: true, count: 12 }), { kind: 'working', count: 12 });
  assert.deepEqual(contractView('C', { ok: false, reason: 'contract-not-found' }), { kind: 'cleared' });
  assert.deepEqual(contractView('C', { ok: false, reason: 'unreachable' }), { kind: 'problem', reason: 'unreachable' });
});

test('a wallet is a stream\'s sender, its receiver or neither', () => {
  assert.equal(roleIn(stream(), SENDER), 'sender');
  assert.equal(roleIn(stream(), RECEIVER), 'receiver');
  assert.equal(roleIn(stream(), STRANGER), null);
});

test('on its first second a stream has nothing to take, and its sender may stop it', () => {
  const asReceiver = streamFigures(stream(), START, 'receiver');
  assert.equal(asReceiver.standing, 'running');
  assert.equal(asReceiver.unlocked, BigInt(0));
  assert.equal(asReceiver.ready, BigInt(0));
  assert.equal(asReceiver.percent, 0);
  assert.equal(asReceiver.secondsLeft, HOUR);
  assert.equal(asReceiver.mayTake, false, 'a take of nothing would be refused, so the button is not offered');
  assert.equal(asReceiver.mayStop, false, 'only the sender stops a stream');
  const asSender = streamFigures(stream(), START, 'sender');
  assert.equal(asSender.mayStop, true);
  assert.equal(asSender.mayTake, false, 'only the receiver takes');
});

test('one second in, the receiver may take exactly what one second unlocked', () => {
  const figures = streamFigures(stream(), START + 1, 'receiver');
  // 36 test XLM over 3,600 seconds: 0.01 test XLM a second.
  assert.equal(figures.unlocked, XLM / BigInt(100));
  assert.equal(figures.ready, XLM / BigInt(100));
  assert.equal(figures.mayTake, true);
  assert.equal(figures.secondsLeft, HOUR - 1);
});

test('the sender may stop until the last second, and no longer once the whole length has passed', () => {
  const before = streamFigures(stream(), START + HOUR - 1, 'sender');
  assert.equal(before.standing, 'running');
  assert.equal(before.mayStop, true);
  assert.ok(before.percent < 100);
  const atEnd = streamFigures(stream(), START + HOUR, 'sender');
  assert.equal(atEnd.standing, 'ended');
  assert.equal(atEnd.mayStop, false, 'the contract would refuse this stop (907)');
  assert.equal(atEnd.percent, 100);
  assert.equal(atEnd.unlocked, BigInt(36) * XLM);
  assert.equal(atEnd.secondsLeft, 0);
  const after = streamFigures(stream(), START + HOUR + 1, 'receiver');
  assert.equal(after.unlocked, BigInt(36) * XLM, 'nothing more unlocks after the end');
  assert.equal(after.mayTake, true);
});

test('the bar shows the unlocked part of the total, to one decimal', () => {
  assert.equal(streamFigures(stream(), START + HOUR / 4, null).percent, 25);
  assert.equal(streamFigures(stream(), START + HOUR / 2, null).percent, 50);
  // 1,234 of 3,600 seconds is 34.27...%: one decimal, rounded down.
  assert.equal(streamFigures(stream(), START + 1_234, null).percent, 34.2);
});

test('the channel marks the part already taken, to one decimal, and never past the unlocked part', () => {
  assert.equal(takenPercent(stream()), 0);
  assert.equal(takenPercent(stream({ taken: BigInt(9) * XLM })), 25);
  assert.equal(takenPercent(stream({ taken: BigInt(36) * XLM })), 100);
  // 12.3456789 of 36 is 34.29...%: cut to one decimal, as the unlocked part is.
  assert.equal(takenPercent(stream({ taken: BigInt(123_456_789) })), 34.2);
  // What is taken was unlocked first, so the taken part never reaches past the unlocked part of the channel.
  const half = stream({ taken: BigInt(18) * XLM });
  assert.ok(takenPercent(half) <= streamFigures(half, START + HOUR / 2, null).percent);
  assert.ok(takenPercent(EXAMPLE_STREAM) <= streamFigures(EXAMPLE_STREAM, exampleAt(0), null).percent);
});

test('a stopped stream keeps the receiver\'s part ready and offers no stop; an emptied one offers nothing', () => {
  // Stopped a quarter in: 9 stay for the receiver, 27 returned.
  const stopped = stream({ stopped: true, returned: BigInt(27) * XLM });
  const asReceiver = streamFigures(stopped, START + HOUR * 2, 'receiver');
  assert.equal(asReceiver.standing, 'stopped');
  assert.equal(asReceiver.unlocked, BigInt(9) * XLM);
  assert.equal(asReceiver.ready, BigInt(9) * XLM);
  assert.equal(asReceiver.mayTake, true);
  assert.equal(streamFigures(stopped, START + HOUR * 2, 'sender').mayStop, false, 'the contract would refuse a second stop (906)');
  const emptied = stream({ stopped: true, returned: BigInt(27) * XLM, taken: BigInt(9) * XLM });
  const figures = streamFigures(emptied, START + HOUR * 2, 'receiver');
  assert.equal(figures.standing, 'emptied');
  assert.equal(figures.mayTake, false);
  assert.equal(figures.mayStop, false);
});

test('a looker-on, like the example, is offered no button', () => {
  const figures = streamFigures(stream(), START + 600, null);
  assert.equal(figures.mayTake, false);
  assert.equal(figures.mayStop, false);
});

test('the counter always shows seven decimals, written the reader\'s way', () => {
  assert.equal(counterNumber(BigInt(0), 'en'), '0.0000000');
  assert.equal(counterNumber(BigInt(0), 'tr'), '0,0000000');
  assert.equal(counterNumber(BigInt(1), 'en'), '0.0000001');
  assert.equal(counterNumber(BigInt(125_000_000), 'en'), '12.5000000');
  assert.equal(counterNumber(BigInt(125_000_000), 'tr'), '12,5000000');
  assert.equal(counterNumber(BigInt('12345678901234'), 'en'), '1,234,567.8901234');
  assert.equal(counterNumber(BigInt('12345678901234'), 'tr'), '1.234.567,8901234');
  assert.equal(counterNumber(BigInt(-5), 'en'), '0.0000000', 'the counter never goes below zero');
});

test('the counter\'s two drawn parts are the whole number and its seven decimals, and together they are the counter', () => {
  assert.deepEqual(counterParts(BigInt(333_888_888), 'en'), { whole: '33', decimals: '.3888888' });
  assert.deepEqual(counterParts(BigInt(333_888_888), 'tr'), { whole: '33', decimals: ',3888888' });
  assert.deepEqual(counterParts(BigInt(0), 'en'), { whole: '0', decimals: '.0000000' });
  assert.deepEqual(counterParts(BigInt(1), 'tr'), { whole: '0', decimals: ',0000001' });
  // A separator of thousands stays in the whole part: only the last mark is the decimal mark.
  assert.deepEqual(counterParts(BigInt('12345678901234'), 'en'), { whole: '1,234,567', decimals: '.8901234' });
  assert.deepEqual(counterParts(BigInt('12345678901234'), 'tr'), { whole: '1.234.567', decimals: ',8901234' });
  assert.deepEqual(counterParts(BigInt(-5), 'en'), { whole: '0', decimals: '.0000000' });
  for (const locale of ['en', 'tr']) {
    for (const stroops of ['0', '1', '9999999', '10000000', '360000000', '99999999999', '12345678901234']) {
      const parts = counterParts(BigInt(stroops), locale);
      assert.equal(parts.whole + parts.decimals, counterNumber(BigInt(stroops), locale), `${locale}: ${stroops}`);
    }
  }
});

test('an amount reads "test XLM", without needless zeros', () => {
  assert.equal(testXlmWords(BigInt(125_000_000), 'en'), t('stellar.testMoney', 'en', { amount: '12.5' }));
  assert.equal(testXlmWords(BigInt(125_000_000), 'tr'), t('stellar.testMoney', 'tr', { amount: '12,5' }));
  for (const locale of BOTH) assert.match(testXlmWords(BigInt(0), locale), /test XLM/);
});

test('a length of time is told in its two largest units', () => {
  const words = (key, locale, count) => (count === undefined ? t(key, locale) : t(key, locale, { count: String(count) }));
  for (const locale of BOTH) {
    assert.equal(lengthWords(0, locale), words('stream.time.seconds', locale, 0));
    assert.equal(lengthWords(1, locale), words('stream.time.second', locale));
    assert.equal(lengthWords(59, locale), words('stream.time.seconds', locale, 59));
    assert.equal(lengthWords(60, locale), words('stream.time.minute', locale));
    assert.equal(lengthWords(61, locale), `${words('stream.time.minute', locale)} ${words('stream.time.second', locale)}`);
    assert.equal(lengthWords(3_600, locale), words('stream.time.hour', locale));
    assert.equal(lengthWords(86_400, locale), words('stream.time.day', locale));
    assert.equal(lengthWords(LONGEST_SECONDS, locale), words('stream.time.days', locale, 90));
    // 2 days, 3 hours, 4 minutes and 5 seconds: the two largest units only.
    assert.equal(lengthWords(2 * 86_400 + 3 * 3_600 + 4 * 60 + 5, locale), `${words('stream.time.days', locale, 2)} ${words('stream.time.hours', locale, 3)}`);
    // An hour and five seconds: the units need not be neighbours.
    assert.equal(lengthWords(3_605, locale), `${words('stream.time.hour', locale)} ${words('stream.time.seconds', locale, 5)}`);
    assert.equal(lengthWords(-4, locale), words('stream.time.seconds', locale, 0));
    assert.equal(lengthWords(1.9, locale), words('stream.time.second', locale));
  }
  assert.equal(lengthWords(90, 'en'), '1 minute 30 seconds');
  assert.equal(lengthWords(90, 'tr'), '1 dakika 30 saniye');
});

test('each standing has a badge in both languages, and each that no longer runs has a line', () => {
  for (const locale of BOTH) {
    const badges = ['running', 'ended', 'stopped', 'emptied'].map((standing) => standingWords(standing, locale));
    assert.equal(new Set(badges).size, 4, `${locale}: two standings read the same`);
    for (const badge of badges) assert.ok(badge.length > 0 && !badge.startsWith('stream.'), badge);
    assert.equal(standingNote('running', locale), null);
    const notes = ['ended', 'stopped', 'emptied'].map((standing) => standingNote(standing, locale));
    assert.equal(new Set(notes).size, 3);
    for (const note of notes) assert.ok(typeof note === 'string' && !note.startsWith('stream.'), String(note));
  }
});

test('each of the contract\'s refusals has its own words, in both languages', () => {
  const codes = Object.keys(STREAM_REFUSALS).map(Number);
  assert.deepEqual([...codes].sort((a, b) => a - b), [10, 900, 901, 902, 903, 904, 905, 906, 907]);
  for (const locale of BOTH) {
    const general = problemWords('call-refused', locale);
    const said = new Map();
    for (const code of codes) {
      const words = refusalWords({ reason: 'call-refused', code }, locale);
      assert.notEqual(words, general, `${locale} ${code} reads as the general refusal`);
      assert.ok(words.length > 0 && !words.startsWith('stream.'), `${locale} ${code}: ${words}`);
      said.set(code, words);
    }
    // The test money's own refusal means the same as the contract's 903; every other number reads differently.
    assert.equal(said.get(10), said.get(903));
    said.delete(10);
    assert.equal(new Set(said.values()).size, 8, `${locale}: two refusals read the same`);
    // A number the app does not know, a refusal with no number, and any other reason: the kit's own words.
    assert.equal(refusalWords({ reason: 'call-refused', code: 908 }, locale), general);
    assert.equal(refusalWords({ reason: 'call-refused', code: 899 }, locale), general);
    assert.equal(refusalWords({ reason: 'call-refused' }, locale), general);
    assert.equal(refusalWords({ reason: 'declined', code: 905 }, locale), problemWords('declined', locale));
    assert.equal(refusalWords({ reason: 'needs-another-signature' }, locale), problemWords('needs-another-signature', locale));
    assert.equal(refusalWords({ reason: 'still-pending' }, locale), problemWords('still-pending', locale));
  }
  assert.notEqual(refusalWords({ reason: 'call-refused', code: 905 }, 'tr'), refusalWords({ reason: 'call-refused', code: 905 }, 'en'));
});

/** The form filled in well; `changes` replaces fields. */
function typed(changes = {}) {
  return { receiver: RECEIVER, total: '12.5', count: '30', unit: 'minutes', ...changes };
}

test('a form that reads well gives the call its receiver, its total in stroops and its length in seconds', () => {
  assert.deepEqual(checkOpenForm(typed(), SENDER, '100', 'en'), { ok: true, receiver: RECEIVER, total: BigInt(125_000_000), seconds: 1_800 });
  // Spaces around the address and the numbers are not the person's mistake.
  assert.deepEqual(checkOpenForm(typed({ receiver: `  ${RECEIVER} `, total: ' 12.5 ', count: ' 30 ' }), SENDER, '100', 'en'), { ok: true, receiver: RECEIVER, total: BigInt(125_000_000), seconds: 1_800 });
  // A Turkish reader writes the decimals after a comma.
  assert.deepEqual(checkOpenForm(typed({ total: '12,5' }), SENDER, '100', 'tr'), { ok: true, receiver: RECEIVER, total: BigInt(125_000_000), seconds: 1_800 });
  assert.equal(checkOpenForm(typed({ unit: 'hours', count: '2' }), SENDER, '100', 'en').seconds, 7_200);
  assert.equal(checkOpenForm(typed({ unit: 'days', count: '1' }), SENDER, '100', 'en').seconds, 86_400);
});

test('the form refuses an empty receiver, an address that is no wallet and the sender\'s own wallet', () => {
  const problem = (receiver) => checkOpenForm(typed({ receiver }), SENDER, '100', 'en');
  assert.deepEqual(problem(''), { ok: false, receiver: 'empty', total: null, length: null });
  assert.equal(problem('   ').receiver, 'empty');
  assert.equal(problem('not an address').receiver, 'not-a-wallet');
  assert.equal(problem(RECEIVER.slice(0, -1)).receiver, 'not-a-wallet');
  assert.equal(problem(RECEIVER.toLowerCase()).receiver, 'not-a-wallet');
  assert.equal(problem(SENDER).receiver, 'own-wallet');
  assert.equal(problem(STRANGER).ok, true);
});

test('the form refuses a total that is empty, not a number, zero or above the wallet, and takes one equal to it', () => {
  const problem = (total, held = '100') => checkOpenForm(typed({ total }), SENDER, held, 'en');
  assert.deepEqual(problem(''), { ok: false, receiver: null, total: 'empty', length: null });
  assert.equal(problem('twelve').total, 'not-a-number');
  assert.equal(problem('0').total, 'not-positive');
  assert.equal(problem('-3').total, 'not-positive');
  assert.equal(problem('1.12345678').total, 'too-many-decimals');
  // The wallet holds exactly 100: one stroop below, the same, one stroop above.
  assert.equal(problem('99.9999999').ok, true);
  assert.equal(problem('100').ok, true);
  assert.equal(problem('100.0000001').total, 'above-wallet');
  // What the network writes for a balance has seven decimals.
  assert.equal(problem('12.5', '12.5000000').ok, true);
  assert.equal(problem('12.5000001', '12.5000000').total, 'above-wallet');
  // A wallet whose test XLM is not known is not held to an amount here: the contract checks it (903).
  assert.equal(problem('5000', null).ok, true);
});

test('the form takes a length from one minute to 90 days, and refuses one on each side', () => {
  const check = (count, unit) => checkOpenForm(typed({ count, unit }), SENDER, '100', 'en');
  assert.deepEqual(check('', 'minutes'), { ok: false, receiver: null, total: null, length: 'empty' });
  assert.equal(check('0', 'minutes').length, 'zero');
  assert.equal(check('000', 'days').length, 'zero');
  assert.equal(check('1', 'minutes').seconds, 60);
  // 90 days is the contract's longest stream, in each unit; one more of the unit is too long.
  assert.equal(check('90', 'days').seconds, LONGEST_SECONDS);
  assert.equal(check('91', 'days').length, 'too-long');
  assert.equal(check('2160', 'hours').seconds, LONGEST_SECONDS);
  assert.equal(check('2161', 'hours').length, 'too-long');
  assert.equal(check('129600', 'minutes').seconds, LONGEST_SECONDS);
  assert.equal(check('129601', 'minutes').length, 'too-long');
  assert.equal(check('9999999', 'minutes').length, 'too-long');
  assert.equal(check('99999999999999999999999', 'days').length, 'too-long');
  // Anything that is not a whole number is asked for again.
  for (const count of ['1.5', '1,5', '-1', 'ten', '1e3', '٣']) assert.equal(check(count, 'minutes').length, 'empty', count);
});

test('every field that is wrong is named at once', () => {
  assert.deepEqual(checkOpenForm({ receiver: SENDER, total: '0', count: '0', unit: 'days' }, SENDER, '100', 'en'), { ok: false, receiver: 'own-wallet', total: 'not-positive', length: 'zero' });
});

test('each of the form\'s refusals and each unit has words in both languages', () => {
  for (const locale of BOTH) {
    const words = [
      ...['empty', 'not-a-wallet', 'own-wallet'].map((problem) => receiverProblemWords(problem, locale)),
      ...['empty', 'not-a-number', 'too-many-decimals', 'not-positive', 'too-large', 'above-wallet'].map((problem) => totalProblemWords(problem, locale)),
      ...['empty', 'zero', 'too-long'].map((problem) => lengthProblemWords(problem, locale)),
      ...LENGTH_UNITS.map((unit) => unitWords(unit, locale)),
    ];
    for (const each of words) assert.ok(each.length > 0 && !/^(?:stream|wallet|error)\./.test(each), `${locale}: ${each}`);
    assert.equal(new Set(words).size, words.length, `${locale}: two refusals read the same`);
    assert.equal(receiverProblemWords('not-a-wallet', locale), problemWords('invalid-address', locale));
  }
  assert.deepEqual(LENGTH_UNITS, ['minutes', 'hours', 'days']);
});

test('a stream\'s number is read as a whole number from 1 to the largest a stream can have', () => {
  // Each limit exactly on it and one on each side.
  assert.deepEqual(['0', '1', '2'].map(readStreamNumber), [null, 1, 2]);
  assert.deepEqual(['4294967294', '4294967295', '4294967296'].map(readStreamNumber), [4_294_967_294, 4_294_967_295, null]);
  assert.equal(readStreamNumber(' 7 '), 7, 'spaces around it are let go');
  for (const typed of ['', ' ', 'seven', '7.0', '7,5', '-7', '+7', '7e2', '0x7', '12345678901']) assert.equal(readStreamNumber(typed), null, typed);
});

test('an address is shortened to its first and last four characters', () => {
  assert.equal(shortAddress(SENDER), `${SENDER.slice(0, 4)}…${SENDER.slice(-4)}`);
  assert.equal(shortAddress('GABC'), 'GABC');
});

test('the example stream starts part unlocked, never ends, and never shows less unlocked than taken', () => {
  assert.equal(exampleAt(0), EXAMPLE_STREAM.started + EXAMPLE_HEAD_START);
  assert.equal(exampleAt(1), exampleAt(0) + 1);
  assert.equal(exampleAt(0.9), exampleAt(0), 'the clock moves in whole seconds');
  assert.equal(exampleAt(-5), exampleAt(0));
  assert.equal(exampleAt(Number.NaN), exampleAt(0));
  const span = EXAMPLE_STREAM.seconds - EXAMPLE_HEAD_START;
  // Its last second before the end, then back to the head start: the example is always running.
  assert.equal(exampleAt(span - 1), EXAMPLE_STREAM.started + EXAMPLE_STREAM.seconds - 1);
  assert.equal(exampleAt(span), exampleAt(0));
  for (const elapsed of [0, 1, 599, span - 1, span, span + 1, 10 * span + 17, 86_400]) {
    const at = exampleAt(elapsed);
    assert.equal(standingAt(EXAMPLE_STREAM, at), 'running', `after ${elapsed} seconds`);
    assert.ok(unlockedAt(EXAMPLE_STREAM, at) >= EXAMPLE_STREAM.taken, `after ${elapsed} seconds`);
    assert.ok(readyAt(EXAMPLE_STREAM, at) > BigInt(0), `after ${elapsed} seconds`);
  }
  // The example names no wallet: its two sides are not addresses.
  assert.ok(!/^[GC][A-Z2-7]{55}$/.test(EXAMPLE_STREAM.sender) && !/^[GC][A-Z2-7]{55}$/.test(EXAMPLE_STREAM.receiver));
});

test('English and Turkish both carry every word of the app, and none reads the same in both by mistake', () => {
  const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('stream.'));
  assert.ok(keys.length >= 90, `only ${keys.length} of the app's words were found, so nothing was measured`);
  // Names, the unit and numbers alone read the same in both languages.
  const sameOnPurpose = new Set(['stream.example.sender', 'stream.example.receiver', 'stream.card.unit']);
  for (const key of keys) {
    assert.ok(typeof MESSAGES.tr[key] === 'string' && MESSAGES.tr[key].trim().length > 0, `tr ${key}`);
    if (!sameOnPurpose.has(key)) assert.notEqual(MESSAGES.tr[key], MESSAGES.en[key], key);
    const placeholders = (words) => [...words.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    assert.deepEqual(placeholders(MESSAGES.tr[key]), placeholders(MESSAGES.en[key]), key);
  }
  for (const key of ['app.title', 'app.tagline']) assert.notEqual(MESSAGES.tr[key], MESSAGES.en[key], key);
  // No other language keeps the kit's own name for the app: it shows the English one.
  for (const [locale, words] of Object.entries(MESSAGES)) {
    if (locale !== 'en' && locale !== 'tr') assert.equal(t('app.title', locale), MESSAGES.en['app.title'], locale);
    assert.equal(Object.hasOwn(words, 'app.title'), locale === 'en' || locale === 'tr', locale);
  }
});

test('no word of the app names the machinery, a real currency or a promise about the contract', () => {
  const refused = /\b(?:transactions?|hash(?:es)?|xdr|soroban|stroops?|lumens?|wasm|keypairs?|horizon|friendbot|tokens?|smart contract|audit\w*|review\w*|verified|safe|secure|guarantee\w*|mainnet|main network|usd|dollars?|euros?|lira)\b|[$€₺]|işlem|denetle\w*|güvenli\w*|garanti\w*|ana ağ/i;
  for (const locale of BOTH) {
    for (const [key, words] of Object.entries(MESSAGES[locale])) {
      if (!key.startsWith('stream.') && key !== 'app.title' && key !== 'app.tagline') continue;
      assert.ok(!refused.test(words), `${locale} ${key}: ${words}`);
    }
  }
  // Without this, a check that could never fire would pass as well as one that works.
  assert.ok(refused.test('Your transaction was sent.') && refused.test('Bu sözleşme güvenlidir.') && refused.test('5 $'));
});
