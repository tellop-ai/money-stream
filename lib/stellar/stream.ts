/**
 * The app's calls to its `stream` contract (`contracts/stream/`): a sender
 * opens a stream of test XLM to a receiver, the receiver takes what has
 * unlocked, and the sender may stop the rest.
 *
 * Built on the three general calls of `contract.ts`, as
 * `docs/stellar/contracts.md` says ("Calling it from the page"):
 *
 *  - {@link readStreamCount}: how many streams the contract has opened. The one
 *    reading a page makes as it loads, and only once the contract is published;
 *  - {@link readWalletStreams}: a wallet's listed streams, sent and received,
 *    with the network's time at the reading. One read, nothing signed;
 *  - {@link readStream}: one stream by its number, for a stream that left a
 *    full list;
 *  - {@link prepareOpen}, {@link prepareTake} and {@link prepareStop}: a call
 *    prepared for the connected wallet to sign;
 *  - {@link openStream}, {@link takeFromStream} and {@link stopStream}: prepared,
 *    signed in the wallet (`signWithWallet`) and sent (`sendCall`), each step
 *    reported through `onStage` so the page can say what it waits for.
 *
 * Amounts are whole stroops in a `bigint`. Times are the network's clock in
 * whole seconds, as ordinary numbers.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`, where
 * `reason` is one of `STELLAR_PROBLEMS` and `code` is the contract's own number
 * when it said no (`call-refused`; {@link STREAM_REFUSALS} names each number).
 * Every answer the network gives is checked for its shape before use.
 *
 * The contract's address comes from its record, through
 * `loadContractRecord('stream')` on the server; it is never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/** The longest stream the contract opens: 90 days, in seconds. The shortest is one second. */
export const LONGEST_SECONDS = 90 * 24 * 60 * 60;

/**
 * How many streams each of a wallet's two lists keeps: 20 it sent and 20 it
 * receives. A stream that left a full list still works by its number.
 */
export const MOST_LISTED = 20;

/** The largest stream number: the contract counts streams in 32 bits. */
const LARGEST_NUMBER = 4_294_967_295;

/**
 * The contract's numbered refusals (`contracts/stream/src/lib.rs`, `Error`), by
 * a name the page gives words to. 10 is the test money's own refusal when a
 * wallet would go below what it must keep: the same meaning as 903.
 */
export const STREAM_REFUSALS = Object.freeze({
  900: 'total-not-positive',
  901: 'length-out-of-range',
  902: 'receiver-is-sender',
  903: 'not-enough-test-money',
  904: 'no-such-stream',
  905: 'nothing-ready',
  906: 'already-stopped',
  907: 'stream-is-over',
  10: 'not-enough-test-money',
} as const);

export type StreamRefusalName = (typeof STREAM_REFUSALS)[keyof typeof STREAM_REFUSALS];

/** The name of one of the contract's refusals, or `undefined` for any other number. */
export function streamRefusalName(code: unknown): StreamRefusalName | undefined {
  if (typeof code !== 'number' || !Object.hasOwn(STREAM_REFUSALS, code)) return undefined;
  return STREAM_REFUSALS[code as keyof typeof STREAM_REFUSALS];
}

/** One stream, as the contract keeps it. */
export type Stream = {
  /** The stream's number: the first stream is 1. */
  readonly number: number;
  /** The wallet that opened the stream and paid its total. */
  readonly sender: string;
  /** The wallet that takes what unlocks. */
  readonly receiver: string;
  /** All the test XLM the sender put in, in stroops. */
  readonly total: bigint;
  /** The second the stream was opened, on the network's clock. */
  readonly started: number;
  /** The stream's length in seconds, counted from `started`. */
  readonly seconds: number;
  /** What the receiver has taken so far, in stroops. */
  readonly taken: bigint;
  /** Whether the sender stopped the stream. */
  readonly stopped: boolean;
  /** What returned to the sender at the stop, in stroops; zero while the stream runs. */
  readonly returned: bigint;
};

/** A call that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type StreamProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

export type StreamCountReading = { readonly ok: true; readonly count: number } | StreamProblem;

export type StreamReading = { readonly ok: true; readonly stream: Stream } | StreamProblem;

export type WalletStreamsReading =
  | {
      readonly ok: true;
      /** The network's time at the reading, in seconds: set the page's counter by it. */
      readonly now: number;
      /** The wallet's listed streams, sent and received together, newest first: at most twice {@link MOST_LISTED}. */
      readonly streams: readonly Stream[];
    }
  | StreamProblem;

export type PreparedStreamCall = { readonly ok: true; readonly xdr: string } | StreamProblem;

/** How an open, a take or a stop ended. `hash` is set when it is, or may be, on the network. */
export type StreamChange =
  | { readonly ok: true; readonly hash: string }
  | (StreamProblem & { readonly hash: string | null });

/** The steps of an open, a take or a stop, in order. */
export type StreamStage = 'preparing' | 'approving' | 'sending';

/* ------------------------------------------------------------------------ */
/* Checking an answer's shape                                               */
/* ------------------------------------------------------------------------ */

const UNEXPECTED: StreamProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });

const ZERO = BigInt(0);

/** The fields of the contract's `Stream`, in the order the network keeps them. */
const STREAM_FIELDS = Object.freeze(['number', 'receiver', 'returned', 'seconds', 'sender', 'started', 'stopped', 'taken', 'total']);

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): StreamProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

function isStreamNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= LARGEST_NUMBER;
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** A count of seconds the network gave as a `u64`, as an ordinary number, or `null` when it is not one. */
function secondsFrom(value: unknown): number | null {
  if (typeof value !== 'bigint' || value < ZERO || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(value);
}

function hasExactly(value: Record<string, unknown>, fields: readonly string[]): boolean {
  const own = Object.keys(value).sort();
  return own.length === fields.length && own.every((name, at) => name === fields[at]);
}

/** The contract's `Stream` as this app's {@link Stream}, or `null` when the answer is not one the contract gives. */
function streamFrom(value: unknown): Stream | null {
  if (!isRecord(value) || Array.isArray(value) || !hasExactly(value, STREAM_FIELDS)) return null;
  const { number, sender, receiver, total, taken, stopped, returned } = value;
  const started = secondsFrom(value.started);
  const seconds = secondsFrom(value.seconds);
  if (!isStreamNumber(number) || !isAddress(sender) || !isAddress(receiver) || sender === receiver) return null;
  if (started === null || seconds === null || seconds < 1 || seconds > LONGEST_SECONDS) return null;
  if (typeof total !== 'bigint' || typeof taken !== 'bigint' || typeof returned !== 'bigint') return null;
  if (typeof stopped !== 'boolean') return null;
  // The total is above zero; the taken and the returned parts are never below zero and never above it together.
  if (total <= ZERO || taken < ZERO || returned < ZERO || taken + returned > total) return null;
  // Only a stop returns anything to the sender.
  if (!stopped && returned !== ZERO) return null;
  return { number, sender, receiver, total, started, seconds, taken, stopped, returned };
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

/** How many streams the contract has opened in all, which is also its newest stream's number. One read. */
export async function readStreamCount(contractId: string, endpoints?: Endpoints): Promise<StreamCountReading> {
  const reading = await readContract(contractId, 'stream_count', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const count = reading.value;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > LARGEST_NUMBER) return UNEXPECTED;
  return { ok: true, count };
}

/** The stream with this number. A number no stream has is `call-refused` with the code 904. One read. */
export async function readStream(contractId: string, number: number, endpoints?: Endpoints): Promise<StreamReading> {
  if (!isStreamNumber(number)) return { ok: false, reason: 'invalid-value' };
  const reading = await readContract(contractId, 'stream', [{ type: 'u32', value: BigInt(number) }], endpoints);
  if (!reading.ok) return problemOf(reading);
  const stream = streamFrom(reading.value);
  return stream !== null && stream.number === number ? { ok: true, stream } : UNEXPECTED;
}

/**
 * One of the two lists in the contract's answer, checked: at most
 * {@link MOST_LISTED} streams, oldest first, each one with `wallet` on the
 * list's own `side`. `null` when the list is not one the contract gives.
 */
function listFrom(value: unknown, wallet: string, side: 'sender' | 'receiver'): Stream[] | null {
  if (!Array.isArray(value) || value.length > MOST_LISTED) return null;
  const streams: Stream[] = [];
  for (const listed of value) {
    const stream = streamFrom(listed);
    if (stream === null || stream[side] !== wallet) return null;
    if (streams.length > 0 && stream.number <= streams[streams.length - 1].number) return null;
    streams.push(stream);
  }
  return streams;
}

/**
 * The streams `wallet` (`G...`) has in its two lists: at most {@link MOST_LISTED}
 * it sent and at most {@link MOST_LISTED} it receives, together and newest
 * first, with the network's time at the reading. A wallet with no stream has
 * an empty list. One read, nothing signed.
 */
export async function readWalletStreams(contractId: string, wallet: string, endpoints?: Endpoints): Promise<WalletStreamsReading> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  const reading = await readContract(contractId, 'streams_of', [{ type: 'address', value: wallet }], endpoints);
  if (!reading.ok) return problemOf(reading);
  const answer = reading.value;
  if (!isRecord(answer) || Array.isArray(answer) || !hasExactly(answer, ['now', 'received', 'sent'])) return UNEXPECTED;
  const now = secondsFrom(answer.now);
  const sent = listFrom(answer.sent, wallet, 'sender');
  const received = listFrom(answer.received, wallet, 'receiver');
  if (now === null || sent === null || received === null) return UNEXPECTED;
  // No stream is in both lists: a sender never streams to their own wallet.
  return { ok: true, now, streams: [...sent, ...received].sort((one, other) => other.number - one.number) };
}

/* ------------------------------------------------------------------------ */
/* Preparing a call                                                         */
/* ------------------------------------------------------------------------ */

const address = (value: string): ContractArgument => ({ type: 'address', value });
const streamNumber = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });

async function prepared(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  wallet: string,
  endpoints?: Endpoints,
): Promise<PreparedStreamCall> {
  const answer = await prepareCall(contractId, method, args, wallet, endpoints);
  return answer.ok ? { ok: true, xdr: answer.xdr } : problemOf(answer);
}

/**
 * A new stream of `total` stroops from `sender` to `receiver` over `seconds`,
 * prepared for the sender's wallet to sign. The receiver is a wallet address
 * (`G...`): the contract would take any address, and test XLM streamed to
 * anything but a wallet could never be taken. The contract itself refuses a
 * total of zero or less (900), a length outside one second to 90 days (901),
 * the sender's own wallet (902) and a total above what the sender holds (903).
 */
export async function prepareOpen(
  contractId: string,
  sender: string,
  receiver: string,
  total: bigint,
  seconds: number,
  endpoints?: Endpoints,
): Promise<PreparedStreamCall> {
  if (!isAccountAddress(receiver)) return { ok: false, reason: 'invalid-address' };
  if (typeof total !== 'bigint' || !Number.isSafeInteger(seconds) || seconds < 0) return { ok: false, reason: 'invalid-value' };
  const args = [address(sender), address(receiver), { type: 'i128', value: total }, { type: 'u64', value: BigInt(seconds) }] as const;
  return prepared(contractId, 'open', args, sender, endpoints);
}

/** The receiver's take of all that is ready in stream `number`, prepared for the receiver's wallet to sign. */
export async function prepareTake(contractId: string, receiver: string, number: number, endpoints?: Endpoints): Promise<PreparedStreamCall> {
  if (!isStreamNumber(number)) return { ok: false, reason: 'invalid-value' };
  return prepared(contractId, 'take', [streamNumber(number)], receiver, endpoints);
}

/** The sender's stop of stream `number`, prepared for the sender's wallet to sign. */
export async function prepareStop(contractId: string, sender: string, number: number, endpoints?: Endpoints): Promise<PreparedStreamCall> {
  if (!isStreamNumber(number)) return { ok: false, reason: 'invalid-value' };
  return prepared(contractId, 'stop', [streamNumber(number)], sender, endpoints);
}

/* ------------------------------------------------------------------------ */
/* Signing and sending                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Sends what the wallet signed and waits a bounded time. A call that may still
 * go through is `still-pending` with its `hash`; one refused on the network
 * keeps its `hash` too (the explorer shows it). One the network never took has
 * none.
 */
export async function sendSignedStreamCall(signedXdr: string, endpoints?: Endpoints): Promise<StreamChange> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

const NO_STAGES = (): void => {};

async function prepareSignSend(
  wallet: string,
  prepare: () => Promise<PreparedStreamCall>,
  onStage: (stage: StreamStage) => void,
  endpoints?: Endpoints,
): Promise<StreamChange> {
  onStage('preparing');
  const call = await prepare();
  if (!call.ok) return { ...call, hash: null };
  onStage('approving');
  const signed = await signWithWallet(call.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedStreamCall(signed.signedXdr, endpoints);
}

/** The sender opens a stream: prepared, signed in the sender's wallet, sent. The total leaves the wallet at once. */
export function openStream(
  contractId: string,
  sender: string,
  receiver: string,
  total: bigint,
  seconds: number,
  onStage: (stage: StreamStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<StreamChange> {
  return prepareSignSend(sender, () => prepareOpen(contractId, sender, receiver, total, seconds, endpoints), onStage, endpoints);
}

/** The receiver takes all that is ready in stream `number`: prepared, signed in the receiver's wallet, sent. */
export function takeFromStream(
  contractId: string,
  receiver: string,
  number: number,
  onStage: (stage: StreamStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<StreamChange> {
  return prepareSignSend(receiver, () => prepareTake(contractId, receiver, number, endpoints), onStage, endpoints);
}

/** The sender stops stream `number`: prepared, signed in the sender's wallet, sent. */
export function stopStream(
  contractId: string,
  sender: string,
  number: number,
  onStage: (stage: StreamStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<StreamChange> {
  return prepareSignSend(sender, () => prepareStop(contractId, sender, number, endpoints), onStage, endpoints);
}
