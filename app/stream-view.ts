/**
 * What the Money Stream page shows, decided from what it knows. Pure: no
 * network, no wallet and no clock of its own, so the page and the checks in
 * `tests/` call the same code.
 *
 *  - {@link contractView}: where the app's contract stands (not published,
 *    being read, working, gone with a cleared test network, or a problem);
 *  - {@link streamFigures}: one stream's numbers at a moment, and which
 *    buttons the connected wallet may press;
 *  - {@link checkOpenForm}: the open form's own refusals, before any call;
 *  - {@link readStreamNumber}: a stream's number as the person typed it;
 *  - the words: amounts, the counter, lengths of time and each refusal.
 *
 * Amounts are whole stroops in a `bigint` and read "test XLM" on the page.
 */

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readyAt, secondsLeft, standingAt, unlockedAt } from '../lib/money-stream/unlocked.ts';
import type { StreamStanding } from '../lib/money-stream/unlocked.ts';
import { balanceToStroops, formatTestMoney, isAccountAddress, STROOPS_PER_UNIT } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import { LONGEST_SECONDS, streamRefusalName } from '../lib/stellar/stream.ts';
import type { Stream, StreamCountReading, StreamRefusalName } from '../lib/stellar/stream.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import type { AmountProblem } from './amount-text.ts';
import { problemWords } from './stellar-problems.ts';

/* ------------------------------------------------------------------------ */
/* The contract                                                             */
/* ------------------------------------------------------------------------ */

/** Where the app's contract stands, as far as the page has found out. */
export type ContractView =
  /** Nobody has published it yet: the page explains how. */
  | { readonly kind: 'not-published' }
  /** Published; its first reading is underway. */
  | { readonly kind: 'reading' }
  /** Published and answering: `count` streams were opened so far. */
  | { readonly kind: 'working'; readonly count: number }
  /** Published once, but the test network no longer has it: the network was cleared. */
  | { readonly kind: 'cleared' }
  /** The reading failed for another reason. */
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The contract's state from its address (`null` before publishing) and its first reading (`null` while underway). */
export function contractView(contractId: string | null, reading: StreamCountReading | null): ContractView {
  if (contractId === null) return { kind: 'not-published' };
  if (reading === null) return { kind: 'reading' };
  if (reading.ok) return { kind: 'working', count: reading.count };
  if (reading.reason === 'contract-not-found') return { kind: 'cleared' };
  return { kind: 'problem', reason: reading.reason };
}

/* ------------------------------------------------------------------------ */
/* One stream                                                               */
/* ------------------------------------------------------------------------ */

/** The connected wallet's part in a stream. */
export type StreamRole = 'sender' | 'receiver';

/** The connected wallet's part in `stream`, or `null` when the stream is not this wallet's. */
export function roleIn(stream: Stream, wallet: string): StreamRole | null {
  if (stream.sender === wallet) return 'sender';
  return stream.receiver === wallet ? 'receiver' : null;
}

/** One stream's numbers at a moment. */
export type StreamFigures = {
  readonly standing: StreamStanding;
  /** The receiver's part so far, taken or not: the counter. */
  readonly unlocked: bigint;
  /** What a take would move now. */
  readonly ready: bigint;
  /** How many seconds the stream still runs. */
  readonly secondsLeft: number;
  /** The unlocked part of the total, from 0 to 100 with one decimal, for the bar. */
  readonly percent: number;
  /** Whether "Take what is ready" is offered: to the receiver, while something is ready. */
  readonly mayTake: boolean;
  /** Whether "Stop" is offered: to the sender, while the stream runs. */
  readonly mayStop: boolean;
};

/** The figures of `stream` at `at` (the network's clock in seconds), for a wallet in `role` (`null`: a looker-on). */
export function streamFigures(stream: Stream, at: number, role: StreamRole | null): StreamFigures {
  const standing = standingAt(stream, at);
  const unlocked = unlockedAt(stream, at);
  const ready = readyAt(stream, at);
  return {
    standing,
    unlocked,
    ready,
    secondsLeft: secondsLeft(stream, at),
    percent: Number((unlocked * BigInt(1000)) / stream.total) / 10,
    mayTake: role === 'receiver' && ready > BigInt(0),
    mayStop: role === 'sender' && standing === 'running',
  };
}

/** The part of the total that the receiver already took, from 0 to 100 with one decimal: the channel's deep part. */
export function takenPercent(stream: Stream): number {
  return Number((stream.taken * BigInt(1000)) / stream.total) / 10;
}

/* ------------------------------------------------------------------------ */
/* Words                                                                    */
/* ------------------------------------------------------------------------ */

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** An amount in words, without needless zeros: "12.5 test XLM", "12,5 test XLM". */
export function testXlmWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

/**
 * The counter's number: always seven decimals, so its digits keep their
 * places while it counts ("3.3333333", then "3.3611111").
 */
export function counterNumber(stroops: bigint, locale: Locale): string {
  const size = stroops < BigInt(0) ? BigInt(0) : stroops;
  const whole = size / STROOPS_PER_UNIT;
  const fraction = (size % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return formatDecimal(`${whole.toString()}.${fraction}`, locale);
}

/**
 * The counter's number in two parts, for drawing the whole part large and
 * the decimals smaller: "33" and ".3888888". The decimals are the decimal
 * mark and the seven digits after it, so the two parts together are always
 * `counterNumber`.
 */
export function counterParts(stroops: bigint, locale: Locale): { readonly whole: string; readonly decimals: string } {
  const number = counterNumber(stroops, locale);
  const mark = number.length - 8;
  return { whole: number.slice(0, mark), decimals: number.slice(mark) };
}

type TimeUnit = { readonly seconds: number; readonly one: string; readonly many: string };

/** The units a length of time is told in, largest first. Each key is written out, so Tellop's word checks see it. */
const TIME_UNITS: readonly TimeUnit[] = Object.freeze([
  { seconds: 86_400, one: 'stream.time.day', many: 'stream.time.days' },
  { seconds: 3_600, one: 'stream.time.hour', many: 'stream.time.hours' },
  { seconds: 60, one: 'stream.time.minute', many: 'stream.time.minutes' },
  { seconds: 1, one: 'stream.time.second', many: 'stream.time.seconds' },
]);

/** A length of time in words, in its two largest units: "2 days 3 hours", "5 minutes", "45 seconds". */
export function lengthWords(seconds: number, locale: Locale): string {
  let left = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const parts: string[] = [];
  for (const unit of TIME_UNITS) {
    const count = Math.floor(left / unit.seconds);
    left -= count * unit.seconds;
    if (count === 0) continue;
    parts.push(count === 1 ? t(unit.one, locale) : t(unit.many, locale, { count: String(count) }));
    if (parts.length === 2) break;
  }
  return parts.length === 0 ? t('stream.time.seconds', locale, { count: '0' }) : parts.join(' ');
}

/** The words of each standing's badge. */
export function standingWords(standing: StreamStanding, locale: Locale): string {
  switch (standing) {
    case 'running':
      return t('stream.standing.running', locale);
    case 'ended':
      return t('stream.standing.ended', locale);
    case 'stopped':
      return t('stream.standing.stopped', locale);
    case 'emptied':
      return t('stream.standing.emptied', locale);
  }
}

/** The line under a stream that no longer runs; a running stream has none. */
export function standingNote(standing: StreamStanding, locale: Locale): string | null {
  switch (standing) {
    case 'running':
      return null;
    case 'ended':
      return t('stream.standing.endedNote', locale);
    case 'stopped':
      return t('stream.standing.stoppedNote', locale);
    case 'emptied':
      return t('stream.standing.emptiedNote', locale);
  }
}

/** The words for each of the contract's refusals. Each key is written out, so Tellop's word checks see it. */
function refusalNameWords(name: StreamRefusalName, locale: Locale): string {
  switch (name) {
    case 'total-not-positive':
      return t('stream.refused.totalNotPositive', locale);
    case 'length-out-of-range':
      return t('stream.refused.lengthOutOfRange', locale);
    case 'receiver-is-sender':
      return t('stream.refused.receiverIsSender', locale);
    case 'not-enough-test-money':
      return t('stream.refused.notEnoughTestMoney', locale);
    case 'no-such-stream':
      return t('stream.refused.noSuchStream', locale);
    case 'nothing-ready':
      return t('stream.refused.nothingReady', locale);
    case 'already-stopped':
      return t('stream.refused.alreadyStopped', locale);
    case 'stream-is-over':
      return t('stream.refused.streamIsOver', locale);
  }
}

/**
 * The words for a call that did not go ahead: the contract's own refusal in
 * its own words when it gave a number the app knows, else the kit's words for
 * the reason.
 */
export function refusalWords(problem: { readonly reason: StellarProblem; readonly code?: number }, locale: Locale): string {
  const name = problem.reason === 'call-refused' ? streamRefusalName(problem.code) : undefined;
  return name === undefined ? problemWords(problem.reason, locale) : refusalNameWords(name, locale);
}

/* ------------------------------------------------------------------------ */
/* The open form                                                            */
/* ------------------------------------------------------------------------ */

/** The units the form offers for a stream's length. */
export type LengthUnit = 'minutes' | 'hours' | 'days';

export const LENGTH_UNITS: readonly LengthUnit[] = Object.freeze(['minutes', 'hours', 'days']);

const UNIT_SECONDS: Readonly<Record<LengthUnit, number>> = Object.freeze({ minutes: 60, hours: 3_600, days: 86_400 });

/** The words of each unit in the form's list. */
export function unitWords(unit: LengthUnit, locale: Locale): string {
  switch (unit) {
    case 'minutes':
      return t('stream.form.minutes', locale);
    case 'hours':
      return t('stream.form.hours', locale);
    case 'days':
      return t('stream.form.days', locale);
  }
}

export type ReceiverProblem = 'empty' | 'not-a-wallet' | 'own-wallet';
export type TotalProblem = AmountProblem | 'above-wallet';
export type LengthProblem = 'empty' | 'zero' | 'too-long';

/** What the person typed into the open form. */
export type OpenFormTyped = {
  readonly receiver: string;
  readonly total: string;
  readonly count: string;
  readonly unit: LengthUnit;
};

/** The form read: ready for the call, or what is wrong with each field (`null`: nothing). */
export type OpenFormCheck =
  | { readonly ok: true; readonly receiver: string; readonly total: bigint; readonly seconds: number }
  | {
      readonly ok: false;
      readonly receiver: ReceiverProblem | null;
      readonly total: TotalProblem | null;
      readonly length: LengthProblem | null;
    };

/** What is wrong with each field of the open form (`null`: nothing). */
export type OpenFormProblems = {
  readonly receiver: ReceiverProblem | null;
  readonly total: TotalProblem | null;
  readonly length: LengthProblem | null;
};

/** A whole number of at most six digits: the longest stream is 129,600 minutes. */
const WHOLE_COUNT = /^[0-9]{1,6}$/;

function checkReceiver(typed: string, sender: string): ReceiverProblem | null {
  if (typed === '') return 'empty';
  if (!isAccountAddress(typed)) return 'not-a-wallet';
  return typed === sender ? 'own-wallet' : null;
}

function checkLength(typed: string, unit: LengthUnit): { readonly seconds: number } | LengthProblem {
  if (typed === '') return 'empty';
  // More than six digits is longer than any stream; anything else that is not a whole number is asked for again.
  if (!WHOLE_COUNT.test(typed)) return /^[0-9]+$/.test(typed) ? 'too-long' : 'empty';
  const seconds = Number(typed) * UNIT_SECONDS[unit];
  if (seconds === 0) return 'zero';
  return seconds > LONGEST_SECONDS ? 'too-long' : { seconds };
}

/**
 * Reads the open form for the connected `sender`, whose wallet holds
 * `testMoney` (as the network writes it; `null` when unknown). The contract
 * checks all of it again; this saves the person a call that would be refused.
 */
export function checkOpenForm(typed: OpenFormTyped, sender: string, testMoney: string | null, locale: Locale): OpenFormCheck {
  const receiverTyped = typed.receiver.trim();
  const receiver = checkReceiver(receiverTyped, sender);
  const amount = readAmount(typed.total, locale);
  const held = testMoney === null ? null : balanceToStroops(testMoney);
  const total: TotalProblem | null = !amount.ok ? amount.problem : held !== null && amount.stroops > held ? 'above-wallet' : null;
  const length = checkLength(typed.count.trim(), typed.unit);
  if (receiver === null && amount.ok && total === null && typeof length !== 'string') {
    return { ok: true, receiver: receiverTyped, total: amount.stroops, seconds: length.seconds };
  }
  return { ok: false, receiver, total, length: typeof length === 'string' ? length : null };
}

export function receiverProblemWords(problem: ReceiverProblem, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('stream.form.receiverEmpty', locale);
    case 'not-a-wallet':
      return problemWords('invalid-address', locale);
    case 'own-wallet':
      return t('stream.form.receiverOwn', locale);
  }
}

export function totalProblemWords(problem: TotalProblem, locale: Locale): string {
  return problem === 'above-wallet' ? t('stream.form.aboveWallet', locale) : amountProblemWords(problem, locale);
}

export function lengthProblemWords(problem: LengthProblem, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('stream.form.lengthEmpty', locale);
    case 'zero':
      return t('stream.form.lengthZero', locale);
    case 'too-long':
      return t('stream.form.lengthTooLong', locale);
  }
}

/* ------------------------------------------------------------------------ */
/* Finding a stream by its number                                           */
/* ------------------------------------------------------------------------ */

/** The largest number a stream can have: the contract counts streams in 32 bits. */
const LARGEST_STREAM_NUMBER = 4_294_967_295;

/** A stream's number as the person typed it, or `null` when it is not a whole number from 1 up. */
export function readStreamNumber(typed: string): number | null {
  const digits = typed.trim();
  if (!/^[0-9]{1,10}$/.test(digits)) return null;
  const number = Number(digits);
  return number >= 1 && number <= LARGEST_STREAM_NUMBER ? number : null;
}
