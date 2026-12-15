/**
 * What the working part of the page knows, and every question it asks the
 * network or the wallet. Plain code with no React in it: `stream-area.tsx`
 * draws its state, and the checks in `tests/` run it against the stand-in
 * network and count what was asked.
 *
 * The rules it keeps, so that the page works inside Tellop, where the app is
 * looked at with no wallet at all:
 *  - As the page loads, it asks the wallet only whether it is there, and the
 *    network only for the published contract's own reading (`readStreamCount`).
 *    Before publishing, the network is asked nothing.
 *  - The wallet's test XLM and its streams are read once after Connect, once
 *    after each call that went through, and when the person presses a button.
 *  - Nothing is ever asked on a timer. The counters are worked out on the page.
 *  - One wallet action at a time: while one is underway, another is not begun.
 *  - "Not published yet", a cleared test network, no wallet, no test XLM and a
 *    "no" in the wallet are ordinary states, kept here as plain values.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import type { FundResult } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import type { BalancesResult } from '../lib/stellar/horizon.ts';
import type { Endpoints, StellarProblem } from '../lib/stellar/network.ts';
import { openStream, readStream, readStreamCount, readWalletStreams, stopStream, takeFromStream } from '../lib/stellar/stream.ts';
import type { Stream, StreamChange, StreamCountReading, StreamReading, StreamStage, WalletStreamsReading } from '../lib/stellar/stream.ts';

import { checkOpenForm, contractView, readStreamNumber, refusalWords, roleIn } from './stream-view.ts';
import type { OpenFormProblems, OpenFormTyped } from './stream-view.ts';

/* ------------------------------------------------------------------------ */
/* What the page knows                                                      */
/* ------------------------------------------------------------------------ */

/** Where the person's wallet stands. */
export type WalletStanding =
  /** The page has not found out yet whether Varial is here. */
  | { readonly kind: 'checking' }
  /** Inside Tellop's preview: no wallet can run, so the card shows the hint and no Connect button. */
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  /** Varial is here and not connected; `problem` is why the last try to connect ended. */
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  /** Connected, but set to another network: nothing of this wallet is read or offered. */
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's test XLM, as far as the page has read it. */
export type TestMoney =
  | { readonly kind: 'reading' }
  /** The network has never seen this wallet: it has no test XLM yet. */
  | { readonly kind: 'none' }
  /** What it holds, as the network writes it. */
  | { readonly kind: 'held'; readonly amount: string }
  /** The reading failed. */
  | { readonly kind: 'unread'; readonly reason: StellarProblem };

/**
 * The connected wallet as the page's parts use it. `testMoney` is what it
 * holds, or `null`; `missing` then says why: it has `'none'`, the reading
 * failed (`'unread'`), or the reading is still underway (`null`).
 */
export type ConnectedWallet = { readonly address: string; readonly testMoney: string | null; readonly missing: 'none' | 'unread' | null };

/** How the last "Get test XLM" ended; `null` before any. */
export type Funding = { readonly ok: true; readonly reference: string | null } | { readonly ok: false; readonly reason: StellarProblem } | null;

/** The connected wallet's streams, as far as the page has read them. */
export type StreamList =
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly streams: readonly Stream[] }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** How a search for a stream by its number stands. */
export type FoundStream =
  | { readonly kind: 'not-a-number' }
  /** The stream is in the list already: nothing was asked. */
  | { readonly kind: 'listed'; readonly number: number }
  | { readonly kind: 'reading'; readonly number: number }
  /** One of the connected wallet's own streams that left its list. */
  | { readonly kind: 'found'; readonly stream: Stream }
  /** A stream between two other wallets: it is not shown. */
  | { readonly kind: 'not-yours'; readonly number: number }
  | { readonly kind: 'none'; readonly number: number }
  | { readonly kind: 'problem'; readonly number: number; readonly reason: StellarProblem };

/** How the last wallet action ended, and where its line shows: under the form, or under the stream with this number. */
export type ChangeNote = {
  readonly where: 'form' | number;
  readonly ok: boolean;
  readonly words: string;
  /** The action's reference on the network, when it is, or may be, there. */
  readonly reference: string | null;
};

/** The network's time at a reading, and this device's time at that moment: the counters run from the two. */
export type NetworkClock = { readonly now: number; readonly deviceMs: number };

export type WorkState = {
  /** The contract's own reading; `null` while underway or before publishing. */
  readonly counting: StreamCountReading | null;
  readonly wallet: WalletStanding;
  readonly testMoney: TestMoney;
  readonly funding: Funding;
  /** `null` while no wallet is connected or the contract does not answer. */
  readonly list: StreamList | null;
  readonly clock: NetworkClock | null;
  readonly found: FoundStream | null;
  /** Whether a wallet action is underway: every other wallet button rests. */
  readonly busy: boolean;
  readonly note: ChangeNote | null;
};

/** What the open form gets back: its fields' problems, or whether the stream opened. */
export type OpenAnswer = { readonly problems: OpenFormProblems | null; readonly opened: boolean };

const READING: TestMoney = Object.freeze({ kind: 'reading' });
const READY: WalletStanding = Object.freeze({ kind: 'ready', problem: null });
const UNEXPECTED = Object.freeze({ ok: false, reason: 'unexpected-answer' } as const);

const AT_FIRST: WorkState = Object.freeze({
  counting: null,
  wallet: Object.freeze({ kind: 'checking' }),
  testMoney: READING,
  funding: null,
  list: null,
  clock: null,
  found: null,
  busy: false,
  note: null,
});

/** Where the wallet stands after a try to connect it. A wallet on another network is not a connected wallet. */
export function walletAfterConnect(answer: ConnectResult): WalletStanding {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/** The connected wallet and what it holds, or `null` while no wallet is connected on the test network. */
export function connectedWallet(wallet: WalletStanding, money: TestMoney): ConnectedWallet | null {
  if (wallet.kind !== 'connected') return null;
  if (money.kind === 'held') return { address: wallet.address, testMoney: money.amount, missing: null };
  return { address: wallet.address, testMoney: null, missing: money.kind === 'reading' ? null : money.kind };
}

/* ------------------------------------------------------------------------ */
/* What it asks                                                             */
/* ------------------------------------------------------------------------ */

/** Every way out of the page: the wallet's own answers and the calls of `lib/stellar/`. */
export type Asks = {
  readonly insidePreview: () => boolean;
  readonly walletStatus: () => Promise<{ readonly available: boolean }>;
  readonly connect: () => Promise<ConnectResult>;
  readonly balances: (address: string) => Promise<BalancesResult>;
  readonly fund: (address: string) => Promise<FundResult>;
  readonly readCount: (contractId: string) => Promise<StreamCountReading>;
  readonly readList: (contractId: string, wallet: string) => Promise<WalletStreamsReading>;
  readonly readOne: (contractId: string, number: number) => Promise<StreamReading>;
  readonly open: (contractId: string, sender: string, receiver: string, total: bigint, seconds: number, onStage: (stage: StreamStage) => void) => Promise<StreamChange>;
  readonly take: (contractId: string, receiver: string, number: number, onStage: (stage: StreamStage) => void) => Promise<StreamChange>;
  readonly stop: (contractId: string, sender: string, number: number, onStage: (stage: StreamStage) => void) => Promise<StreamChange>;
};

/** The real ways out, through `lib/stellar/`. `endpoints` is for the checks, which name a stand-in network. */
export function asksThrough(endpoints?: Endpoints): Asks {
  return Object.freeze({
    insidePreview: insideTellopPreview,
    walletStatus: freighterStatus,
    connect: connectWallet,
    balances: (address: string) => loadBalances(address, endpoints),
    fund: (address: string) => fundWithTestMoney(address, endpoints),
    readCount: (contractId: string) => readStreamCount(contractId, endpoints),
    readList: (contractId: string, wallet: string) => readWalletStreams(contractId, wallet, endpoints),
    readOne: (contractId: string, number: number) => readStream(contractId, number, endpoints),
    open: (contractId, sender, receiver, total, seconds, onStage) => openStream(contractId, sender, receiver, total, seconds, onStage, endpoints),
    take: (contractId, receiver, number, onStage) => takeFromStream(contractId, receiver, number, onStage, endpoints),
    stop: (contractId, sender, number, onStage) => stopStream(contractId, sender, number, onStage, endpoints),
  });
}

/* ------------------------------------------------------------------------ */
/* The working part                                                         */
/* ------------------------------------------------------------------------ */

export type StreamWork = {
  /** The state now. A new object after each change, so React knows when to draw. */
  readonly state: () => WorkState;
  /** Tells `listener` after each change; the answer stops that. */
  readonly subscribe: (listener: () => void) => () => void;
  /** What the page does as it loads. A second call does nothing. */
  readonly load: () => void;
  /** "Check again" under a contract that did not answer. */
  readonly checkContract: () => void;
  readonly connect: () => Promise<void>;
  /** Lets go of the connected wallet, so that another account of the person's Varial can connect. */
  readonly changeWallet: () => void;
  readonly getTestMoney: () => Promise<void>;
  /** "Try again" after the wallet's test XLM could not be read. */
  readonly readTestMoney: () => void;
  /** "Check again" above the list: the streams once more, and whether the contract still answers. */
  readonly checkStreams: () => void;
  /** The form's button: clears the last line, checks the fields, and only then asks the wallet. */
  readonly open: (typed: OpenFormTyped, onStage: (stage: StreamStage) => void) => Promise<OpenAnswer>;
  readonly take: (number: number, onStage: (stage: StreamStage) => void) => Promise<void>;
  readonly stop: (number: number, onStage: (stage: StreamStage) => void) => Promise<void>;
  /** Looks for one of the wallet's streams that left its list, by the number the person typed. */
  readonly find: (typed: string) => Promise<void>;
};

/**
 * The working part for the contract at `contractId` (`null` before the person
 * publishes it), with its words in `locale`.
 */
export function streamWork(contractId: string | null, locale: Locale, asks: Asks = asksThrough()): StreamWork {
  let state = AT_FIRST;
  let loaded = false;
  /** The wallet whose streams are on the page, or `null`. */
  let listedFor: string | null = null;
  /** A count for each kind of reading: an answer to an older question is dropped. */
  const turns = { count: 0, list: 0, money: 0, found: 0 };
  const listeners = new Set<() => void>();

  const set = (changes: Partial<WorkState>): void => {
    state = Object.freeze({ ...state, ...changes });
    for (const tell of [...listeners]) tell();
  };
  const address = (): string | null => (state.wallet.kind === 'connected' ? state.wallet.address : null);

  const readList = (keep: boolean): void => {
    const wallet = address();
    if (contractId === null || wallet === null) return;
    turns.list += 1;
    const turn = turns.list;
    if (!keep) set({ list: { kind: 'reading' } });
    void asks
      .readList(contractId, wallet)
      .catch(() => UNEXPECTED)
      .then((answer) => {
        if (turn !== turns.list) return;
        if (answer.ok) set({ list: { kind: 'read', streams: answer.streams }, clock: { now: answer.now, deviceMs: Date.now() } });
        else set({ list: { kind: 'problem', reason: answer.reason } });
      });
  };

  /** Reads the connected wallet's streams once the contract answers, and forgets them when either goes. */
  const followWallet = (): void => {
    const wallet = contractView(contractId, state.counting).kind === 'working' ? address() : null;
    if (wallet === listedFor) return;
    listedFor = wallet;
    turns.list += 1;
    turns.found += 1;
    set({ list: null, clock: null, found: null, note: null });
    if (wallet !== null) readList(false);
  };

  /** Reads the contract; `keep` leaves the last good answer on screen meanwhile. */
  const readCount = (keep: boolean): void => {
    if (contractId === null) return;
    turns.count += 1;
    const turn = turns.count;
    if (!keep) {
      set({ counting: null });
      followWallet();
    }
    void asks
      .readCount(contractId)
      .catch(() => UNEXPECTED)
      .then((answer) => {
        if (turn !== turns.count) return;
        const last = state.counting;
        // A new reading that failed keeps the last good one on screen, unless it says that the contract is gone.
        const keepLast = keep && !answer.ok && answer.reason !== 'contract-not-found' && last !== null && last.ok;
        if (!keepLast) set({ counting: answer });
        followWallet();
      });
  };

  /** Reads the connected wallet's test XLM; `keep` leaves the last amount on screen meanwhile. */
  const readMoney = (keep: boolean): void => {
    const wallet = address();
    if (wallet === null) return;
    turns.money += 1;
    const turn = turns.money;
    if (!keep) set({ testMoney: READING });
    void asks
      .balances(wallet)
      .catch(() => UNEXPECTED)
      .then((answer) => {
        if (turn !== turns.money) return;
        if (answer.ok) set({ testMoney: answer.state === 'funded' ? { kind: 'held', amount: answer.testMoney } : { kind: 'none' } });
        // A new reading that failed keeps the last known amount, so the form does not go away after a call.
        else if (!keep || state.testMoney.kind !== 'held') set({ testMoney: { kind: 'unread', reason: answer.reason } });
      });
  };

  const lookUp = async (id: string, number: number, wallet: string): Promise<FoundStream> => {
    const answer = await asks.readOne(id, number).catch(() => UNEXPECTED);
    if (answer.ok) return roleIn(answer.stream, wallet) === null ? { kind: 'not-yours', number } : { kind: 'found', stream: answer.stream };
    if (answer.reason === 'call-refused' && 'code' in answer && answer.code === 904) return { kind: 'none', number };
    return { kind: 'problem', number, reason: answer.reason };
  };

  /** Reads the found stream once more, after a call or a "Check again"; its card stays meanwhile. */
  const readFoundAgain = (): void => {
    const wallet = address();
    if (contractId === null || wallet === null || state.found === null || state.found.kind !== 'found') return;
    turns.found += 1;
    const turn = turns.found;
    void lookUp(contractId, state.found.stream.number, wallet).then((found) => {
      if (turn === turns.found) set({ found });
    });
  };

  /** Runs one wallet action, says how it ended, and after a success reads everything it changed once more. */
  const change = async (where: 'form' | number, doneWords: string, work: () => Promise<StreamChange>): Promise<boolean> => {
    if (state.busy) return false;
    set({ busy: true, note: null });
    let answer: StreamChange;
    try {
      answer = await work();
    } catch {
      answer = { ok: false, reason: 'unexpected-answer', hash: null };
    }
    const words = answer.ok ? doneWords : refusalWords(answer, locale);
    set({ busy: false, note: { where, ok: answer.ok, words, reference: answer.hash } });
    if (answer.ok) {
      readList(true);
      readCount(true);
      readMoney(true);
      readFoundAgain();
    }
    return answer.ok;
  };

  return Object.freeze({
    state: () => state,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    load() {
      if (loaded) return;
      loaded = true;
      if (asks.insidePreview()) {
        set({ wallet: { kind: 'preview' } });
      } else {
        void asks
          .walletStatus()
          .catch(() => ({ available: false }))
          .then((status) => {
            if (state.wallet.kind === 'checking') set({ wallet: status.available ? READY : { kind: 'missing' } });
          });
      }
      readCount(false);
    },

    checkContract: () => readCount(false),

    async connect() {
      const before = state.wallet;
      if (before.kind !== 'ready' && before.kind !== 'wrong-network') return;
      set({ wallet: before.kind === 'wrong-network' ? { ...before, busy: true } : { kind: 'connecting' } });
      let answer: ConnectResult;
      try {
        answer = await asks.connect();
      } catch {
        answer = { ok: false, reason: 'wallet-error' };
      }
      set({ wallet: walletAfterConnect(answer), testMoney: READING, funding: null });
      readMoney(false);
      followWallet();
    },

    changeWallet() {
      if (state.wallet.kind !== 'connected' || state.busy) return;
      turns.money += 1;
      set({ wallet: READY, testMoney: READING, funding: null });
      followWallet();
    },

    async getTestMoney() {
      const wallet = address();
      if (wallet === null || state.busy) return;
      set({ busy: true, funding: null });
      let answer: FundResult | typeof UNEXPECTED;
      try {
        answer = await asks.fund(wallet);
      } catch {
        answer = UNEXPECTED;
      }
      if (!answer.ok) {
        set({ busy: false, funding: { ok: false, reason: answer.reason } });
        return;
      }
      set({ busy: false, funding: answer.state === 'funded' ? { ok: true, reference: answer.hash } : null });
      readMoney(true);
    },

    readTestMoney: () => readMoney(false),

    checkStreams() {
      readList(false);
      readCount(true);
      readFoundAgain();
    },

    async open(typed, onStage) {
      if (state.busy) return { problems: null, opened: false };
      // An earlier line goes before anything is checked, so a refused field never stands beside an old success.
      set({ note: null });
      const wallet = connectedWallet(state.wallet, state.testMoney);
      if (contractId === null || wallet === null) return { problems: null, opened: false };
      const check = checkOpenForm(typed, wallet.address, wallet.testMoney, locale);
      if (!check.ok) return { problems: { receiver: check.receiver, total: check.total, length: check.length }, opened: false };
      const opened = await change('form', t('stream.opened', locale), () =>
        asks.open(contractId, wallet.address, check.receiver, check.total, check.seconds, onStage),
      );
      return { problems: null, opened };
    },

    async take(number, onStage) {
      const wallet = address();
      if (contractId === null || wallet === null) return;
      await change(number, t('stream.took', locale), () => asks.take(contractId, wallet, number, onStage));
    },

    async stop(number, onStage) {
      const wallet = address();
      if (contractId === null || wallet === null) return;
      await change(number, t('stream.stopDone', locale), () => asks.stop(contractId, wallet, number, onStage));
    },

    async find(typed) {
      const wallet = address();
      const list = state.list;
      if (contractId === null || wallet === null || list === null || list.kind !== 'read') return;
      turns.found += 1;
      const turn = turns.found;
      const number = readStreamNumber(typed);
      if (number === null) {
        set({ found: { kind: 'not-a-number' } });
      } else if (list.streams.some((stream) => stream.number === number)) {
        set({ found: { kind: 'listed', number } });
      } else {
        set({ found: { kind: 'reading', number } });
        const found = await lookUp(contractId, number, wallet);
        if (turn === turns.found) set({ found });
      }
    },
  });
}
