/**
 * The working part of the page (`app/stream-work.ts`): what it knows, and
 * every question it asks the network or the wallet, run here against the
 * stand-in network of `tests/fixtures/stellar/fake-network.mjs`. Each test
 * names exactly what was asked, in order.
 *
 * Held here: before publishing the network is asked nothing; a published
 * contract is read once as the page loads, and never again as time passes; the
 * wallet is only asked whether it is there, and not even that inside Tellop's
 * preview; a wallet on another network is not a connected wallet; after
 * Connect the wallet's test XLM and its streams are read once each; after a
 * call that went through, the streams, the contract and the test XLM are read
 * once more each, and after one that did not, nothing; one wallet action at a
 * time; the form's own refusal clears an earlier success and asks nothing; a
 * wallet with no test XLM, or whose test XLM could not be read, is told apart;
 * a stream that left the list is found by its number with one reading; a
 * cleared test network shows on "Check again"; and the files that draw the
 * page ask nothing themselves and hold no timer.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

import { xdr } from '@stellar/stellar-sdk';

import { problemWords } from '../app/stellar-problems.ts';
import { contractView } from '../app/stream-view.ts';
import { asksThrough, connectedWallet, streamWork, walletAfterConnect } from '../app/stream-work.ts';
import { t } from '../lib/i18n/index.js';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  HORIZON,
  RPC,
  WALLET,
  captureConsole,
  horizonAccount,
  horizonNotFound,
  installFakeNetwork,
  invocationOf,
  readBack,
  scAddress,
  scBool,
  scI128,
  scU64,
  simulationError,
  simulationSuccess,
  testAccount,
} from './fixtures/stellar/fake-network.mjs';

const ME = WALLET.publicKey();
const OTHER = FRIEND.publicKey();
const THIRD = testAccount(4).publicKey();
const START = 1_800_000_000;
const XLM = BigInt(10_000_000);
const REFERENCE = 'ab'.repeat(32);
const NO_STAGES = () => {};

/** Lets every answer underway arrive. */
const settle = () => new Promise((done) => setImmediate(done));

function struct(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key] })),
  );
}

/** A stream of 36 test XLM over one hour from `sender` to `receiver`, as the contract answers it. */
function streamAnswer(number, sender = ME, receiver = OTHER) {
  return struct({
    number: xdr.ScVal.scvU32(number),
    sender: scAddress(sender),
    receiver: scAddress(receiver),
    total: scI128(BigInt(36) * XLM),
    started: scU64(START),
    seconds: scU64(3_600),
    taken: scI128(0),
    stopped: scBool(false),
    returned: scI128(0),
  });
}

/**
 * Runs `check` with a stand-in network that answers the contract's three
 * reads and the wallet's own test XLM. `answers` may replace `count`, `sent`,
 * `received` and `one` (each a value, or a function for an answer of its own)
 * and `account` (`'funded'`, `'none'` or `'unreachable'`), also while it runs.
 */
async function withNetwork(check, answers = {}) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  const now = { count: 3, sent: [], received: [], one: () => simulationError('Error(Contract, #904)'), account: 'funded', ...answers };
  network.rpc('simulateTransaction', (params) => {
    const call = invocationOf(readBack(params.transaction));
    if (call.name === 'stream_count') return typeof now.count === 'function' ? now.count() : simulationSuccess(xdr.ScVal.scvU32(now.count));
    if (call.name === 'stream') return now.one(call);
    assert.equal(call.name, 'streams_of');
    return simulationSuccess(struct({ now: scU64(START + 900), sent: xdr.ScVal.scvVec(now.sent), received: xdr.ScVal.scvVec(now.received) }));
  });
  for (const keypair of [WALLET, FRIEND]) {
    network.horizon(`accounts/${keypair.publicKey()}`, () => {
      if (now.account === 'unreachable') throw new TypeError('fetch failed');
      return now.account === 'funded' ? horizonAccount(keypair, { testMoney: '250.5000000' }) : horizonNotFound();
    });
  }
  /** What was asked of the network since the last look, in order, in plain names. */
  let seen = 0;
  const asked = () => {
    const names = network.requests.slice(seen).map((request) => {
      if (request.url === RPC) return invocationOf(readBack(request.json.params.transaction)).name;
      return request.url.startsWith(`${HORIZON}/accounts/`) ? `test XLM of ${request.url.endsWith(ME) ? 'me' : 'another'}` : request.url;
    });
    seen = network.requests.length;
    return names;
  };
  try {
    await check({ now, asked });
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected.map((request) => request.url), [], 'every request went to an address the stand-in answers');
}

/**
 * The working part on the stand-in network, with a wallet that is there and
 * connects as `address`. The three wallet actions end as `changes` says (each
 * a function that answers how the call ended) and are counted in `calls`.
 */
function work({ contractId = CONTRACT_ID, locale = 'en', preview = false, available = true, connect, changes = {} } = {}) {
  const calls = { status: 0, connect: 0, open: [], take: [], stop: [] };
  const went = async () => ({ ok: true, hash: REFERENCE });
  const asks = {
    ...asksThrough(ENDPOINTS),
    insidePreview: () => preview,
    walletStatus: async () => {
      calls.status += 1;
      return { available };
    },
    connect: async () => {
      calls.connect += 1;
      return connect === undefined ? { ok: true, address: ME } : connect();
    },
    open: async (id, sender, receiver, total, seconds) => {
      calls.open.push({ sender, receiver, total, seconds });
      return (changes.open ?? went)();
    },
    take: async (id, receiver, number) => {
      calls.take.push({ receiver, number });
      return (changes.take ?? went)();
    },
    stop: async (id, sender, number) => {
      calls.stop.push({ sender, number });
      return (changes.stop ?? went)();
    },
  };
  return { page: streamWork(contractId, locale, asks), calls };
}

/** A page that has loaded and connected its wallet, with everything it asked for that already looked at. */
async function connected(network, options) {
  const made = work(options);
  made.page.load();
  await settle();
  await made.page.connect();
  await settle();
  network.asked();
  return made;
}

const GOOD_FORM = Object.freeze({ receiver: OTHER, total: '12.5', count: '30', unit: 'minutes' });

/* ------------------------------------------------------------------------ */
/* As the page loads                                                        */
/* ------------------------------------------------------------------------ */

test('before publishing, the page asks the network nothing and the wallet only whether it is there', async () => {
  await withNetwork(async ({ asked }) => {
    const { page, calls } = work({ contractId: null });
    assert.deepEqual(page.state().wallet, { kind: 'checking' });
    page.load();
    await settle();
    assert.deepEqual(asked(), []);
    assert.equal(calls.status, 1);
    assert.equal(calls.connect, 0, 'nothing is asked of Varial until the person presses Connect');
    assert.deepEqual(page.state().wallet, { kind: 'ready', problem: null });
    assert.equal(contractView(null, page.state().counting).kind, 'not-published');

    // Even a connected wallet reads only its own test XLM: there is no contract to ask for streams.
    await page.connect();
    await settle();
    assert.deepEqual(asked(), ['test XLM of me']);
    assert.equal(page.state().list, null);
  });
});

test('a published contract is read once as the page loads, and never again as time passes', async () => {
  await withNetwork(async ({ asked }) => {
    mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    try {
      const { page, calls } = work();
      assert.equal(contractView(CONTRACT_ID, page.state().counting).kind, 'reading');
      page.load();
      // React mounts twice while the app is built: the second load asks nothing more.
      page.load();
      await settle();
      assert.deepEqual(asked(), ['stream_count']);
      assert.equal(calls.status, 1);
      assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'working', count: 3 });

      await page.connect();
      await settle();
      assert.deepEqual(asked().sort(), ['streams_of', 'test XLM of me']);

      // A day goes by with the page open: no timer of the page asks anything.
      mock.timers.tick(24 * 60 * 60 * 1000);
      await settle();
      assert.deepEqual(asked(), []);
    } finally {
      mock.timers.reset();
    }
  });
});

test('inside Tellop’s preview the wallet is not even looked for, and a browser without Varial says so', async () => {
  await withNetwork(async ({ asked }) => {
    const inPreview = work({ preview: true });
    inPreview.page.load();
    await settle();
    assert.deepEqual(inPreview.page.state().wallet, { kind: 'preview' });
    assert.equal(inPreview.calls.status, 0);
    // No Connect is offered there, and a connect that is asked for anyway does nothing.
    await inPreview.page.connect();
    assert.equal(inPreview.calls.connect, 0);
    assert.deepEqual(asked(), ['stream_count']);

    const noWallet = work({ available: false });
    noWallet.page.load();
    await settle();
    assert.deepEqual(noWallet.page.state().wallet, { kind: 'missing' });
  });
});

test('a cleared test network, and a network that cannot be reached, are states of the contract', async () => {
  await withNetwork(
    async ({ now, asked }) => {
      const { page } = work();
      page.load();
      await settle();
      assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'cleared' });
      // A wallet may connect, but no streams are asked of a contract that is gone.
      await page.connect();
      await settle();
      assert.deepEqual(asked(), ['stream_count', 'test XLM of me']);
      assert.equal(page.state().list, null);

      // Published again: "Check again" reads the contract, and then the connected wallet's streams.
      now.count = 0;
      page.checkContract();
      assert.equal(contractView(CONTRACT_ID, page.state().counting).kind, 'reading');
      await settle();
      assert.deepEqual(asked(), ['stream_count', 'streams_of']);
      assert.deepEqual(page.state().list, { kind: 'read', streams: [] });

      now.count = () => Promise.reject(new TypeError('fetch failed'));
      page.checkContract();
      await settle();
      assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'problem', reason: 'unreachable' });
      assert.equal(page.state().list, null, 'the streams go while the contract does not answer');
    },
    { count: () => simulationError('Error(Storage, MissingValue)') },
  );
});

/* ------------------------------------------------------------------------ */
/* The wallet                                                               */
/* ------------------------------------------------------------------------ */

test('where the wallet stands after a try to connect', () => {
  assert.deepEqual(walletAfterConnect({ ok: true, address: ME }), { kind: 'connected', address: ME });
  // A wallet set to another network is never treated as connected.
  assert.deepEqual(walletAfterConnect({ ok: false, reason: 'wrong-network', address: ME }), { kind: 'wrong-network', address: ME, busy: false });
  assert.deepEqual(walletAfterConnect({ ok: false, reason: 'wallet-missing' }), { kind: 'missing' });
  assert.deepEqual(walletAfterConnect({ ok: false, reason: 'open-in-browser' }), { kind: 'preview' });
  assert.deepEqual(walletAfterConnect({ ok: false, reason: 'declined' }), { kind: 'ready', problem: 'declined' });
  assert.deepEqual(walletAfterConnect({ ok: false, reason: 'wallet-error' }), { kind: 'ready', problem: 'wallet-error' });
});

test('the connected wallet as the page uses it: what it holds, or why that is not known', () => {
  const wallet = { kind: 'connected', address: ME };
  assert.deepEqual(connectedWallet(wallet, { kind: 'held', amount: '12.5' }), { address: ME, testMoney: '12.5', missing: null });
  assert.deepEqual(connectedWallet(wallet, { kind: 'none' }), { address: ME, testMoney: null, missing: 'none' });
  assert.deepEqual(connectedWallet(wallet, { kind: 'unread', reason: 'busy' }), { address: ME, testMoney: null, missing: 'unread' });
  assert.deepEqual(connectedWallet(wallet, { kind: 'reading' }), { address: ME, testMoney: null, missing: null });
  for (const other of [{ kind: 'checking' }, { kind: 'preview' }, { kind: 'missing' }, { kind: 'ready', problem: null }, { kind: 'connecting' }, { kind: 'wrong-network', address: ME, busy: false }]) {
    assert.equal(connectedWallet(other, { kind: 'held', amount: '12.5' }), null, other.kind);
  }
});

test('after Connect the wallet’s test XLM and its streams are read once each', async () => {
  await withNetwork(
    async ({ asked }) => {
      const { page } = work();
      page.load();
      await settle();
      asked();
      const connecting = page.connect();
      assert.deepEqual(page.state().wallet, { kind: 'connecting' });
      await connecting;
      assert.deepEqual(page.state().testMoney, { kind: 'reading' });
      assert.deepEqual(page.state().list, { kind: 'reading' });
      await settle();
      assert.deepEqual(asked().sort(), ['streams_of', 'test XLM of me']);
      assert.deepEqual(page.state().wallet, { kind: 'connected', address: ME });
      assert.deepEqual(page.state().testMoney, { kind: 'held', amount: '250.5' });
      // Newest first, the sent and the received together, with the network's clock for the counters.
      assert.deepEqual(page.state().list.streams.map((stream) => stream.number), [9, 7, 4]);
      assert.equal(page.state().clock.now, START + 900);
    },
    { sent: [streamAnswer(4), streamAnswer(9)], received: [streamAnswer(7, OTHER, ME)] },
  );
});

test('a wallet on another network, a "no" in Varial and a missing wallet read nothing of any wallet', async () => {
  await withNetwork(async ({ asked }) => {
    const answers = [{ ok: false, reason: 'wrong-network', address: ME }];
    const { page, calls } = work({ connect: () => answers.shift() });
    page.load();
    await settle();
    asked();
    await page.connect();
    await settle();
    assert.deepEqual(page.state().wallet, { kind: 'wrong-network', address: ME, busy: false });
    assert.equal(connectedWallet(page.state().wallet, page.state().testMoney), null);
    assert.equal(page.state().list, null);
    assert.deepEqual(asked(), []);

    // "Check again" after the person said no in Varial: the reason shows, and Connect is offered again.
    answers.push({ ok: false, reason: 'declined' });
    await page.connect();
    assert.deepEqual(page.state().wallet, { kind: 'ready', problem: 'declined' });
    // Then Varial is set to the test network, and the wallet connects.
    answers.push({ ok: true, address: ME });
    await page.connect();
    await settle();
    assert.equal(calls.connect, 3);
    assert.deepEqual(asked().sort(), ['streams_of', 'test XLM of me']);
  });
});

test('a wallet with no test XLM is told apart from one whose test XLM could not be read', async () => {
  await withNetwork(
    async ({ now, asked }) => {
      const { page } = await connected({ asked });
      assert.deepEqual(page.state().testMoney, { kind: 'none' });
      assert.equal(connectedWallet(page.state().wallet, page.state().testMoney).missing, 'none');

      now.account = 'unreachable';
      page.readTestMoney();
      await settle();
      assert.deepEqual(page.state().testMoney, { kind: 'unread', reason: 'unreachable' });
      assert.equal(connectedWallet(page.state().wallet, page.state().testMoney).missing, 'unread');

      // "Try again" is one reading.
      now.account = 'funded';
      page.readTestMoney();
      assert.deepEqual(page.state().testMoney, { kind: 'reading' });
      await settle();
      assert.deepEqual(page.state().testMoney, { kind: 'held', amount: '250.5' });
      assert.deepEqual(asked(), ['test XLM of me', 'test XLM of me']);
    },
    { account: 'none' },
  );
});

test('"Connect another wallet" lets go of the wallet and its streams, and the next Connect reads the other wallet', async () => {
  await withNetwork(
    async ({ asked }) => {
      const answers = [{ ok: true, address: ME }, { ok: true, address: OTHER }];
      const { page } = await connected({ asked }, { connect: () => answers.shift() });
      assert.equal(page.state().list.streams.length, 1);

      page.changeWallet();
      assert.deepEqual(page.state().wallet, { kind: 'ready', problem: null });
      assert.equal(page.state().list, null);
      assert.equal(page.state().clock, null);
      assert.deepEqual(asked(), [], 'letting go asks nothing');

      // The person switched the account in Varial: the page now reads as the receiver.
      await page.connect();
      await settle();
      assert.deepEqual(page.state().wallet, { kind: 'connected', address: OTHER });
      assert.deepEqual(asked().sort(), ['streams_of', 'test XLM of another']);
    },
    { sent: [streamAnswer(4)] },
  );
});

/* ------------------------------------------------------------------------ */
/* An open, a take and a stop                                               */
/* ------------------------------------------------------------------------ */

test('after a call that went through, the streams, the contract and the wallet’s test XLM are read once more each', async () => {
  await withNetwork(
    async ({ now, asked }) => {
      const { page, calls } = await connected({ asked });

      now.count = 4;
      const taking = page.take(7, NO_STAGES);
      assert.equal(page.state().busy, true);
      await taking;
      assert.equal(page.state().busy, false);
      assert.deepEqual(calls.take, [{ receiver: ME, number: 7 }]);
      assert.deepEqual(page.state().note, { where: 7, ok: true, words: t('stream.took', 'en'), reference: REFERENCE });
      await settle();
      assert.deepEqual(asked().sort(), ['stream_count', 'streams_of', 'test XLM of me']);
      assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'working', count: 4 });

      await page.stop(4, NO_STAGES);
      await settle();
      assert.deepEqual(calls.stop, [{ sender: ME, number: 4 }]);
      assert.equal(page.state().note.words, t('stream.stopDone', 'en'));
      assert.deepEqual(asked().sort(), ['stream_count', 'streams_of', 'test XLM of me']);

      const answer = await page.open(GOOD_FORM, NO_STAGES);
      await settle();
      assert.deepEqual(answer, { problems: null, opened: true });
      // The form's words reach the call as the contract takes them: stroops and seconds.
      assert.deepEqual(calls.open, [{ sender: ME, receiver: OTHER, total: BigInt(125_000_000), seconds: 1_800 }]);
      assert.deepEqual(page.state().note, { where: 'form', ok: true, words: t('stream.opened', 'en'), reference: REFERENCE });
      assert.deepEqual(asked().sort(), ['stream_count', 'streams_of', 'test XLM of me']);
    },
    { sent: [streamAnswer(4)], received: [streamAnswer(7, OTHER, ME)] },
  );
});

test('a call that did not go through says why in words, in both languages, and reads nothing again', async () => {
  for (const locale of ['en', 'tr']) {
    await withNetwork(async ({ asked }) => {
      const ends = [
        { ok: false, reason: 'call-refused', code: 905, hash: null },
        { ok: false, reason: 'declined', hash: null },
        { ok: false, reason: 'still-pending', hash: REFERENCE },
      ];
      const { page } = await connected({ asked }, { locale, changes: { take: async () => ends.shift(), stop: () => Promise.reject(new Error('lost')) } });

      await page.take(7, NO_STAGES);
      assert.deepEqual(page.state().note, { where: 7, ok: false, words: t('stream.refused.nothingReady', locale), reference: null });
      await page.take(7, NO_STAGES);
      assert.equal(page.state().note.words, problemWords('declined', locale));
      // Still on its way: its reference stays, for the link.
      await page.take(7, NO_STAGES);
      assert.deepEqual(page.state().note, { where: 7, ok: false, words: problemWords('still-pending', locale), reference: REFERENCE });
      // A call that broke in a way nobody planned for is still an answer in words, and the page is not left busy.
      await page.stop(4, NO_STAGES);
      assert.deepEqual(page.state().note, { where: 4, ok: false, words: problemWords('unexpected-answer', locale), reference: null });
      assert.equal(page.state().busy, false);
      await settle();
      assert.deepEqual(asked(), []);
    });
  }
});

test('one wallet action at a time: while one is underway, another is not begun', async () => {
  await withNetwork(async ({ asked }) => {
    let finish;
    const held = new Promise((done) => {
      finish = done;
    });
    const { page, calls } = await connected({ asked }, { changes: { take: () => held } });
    const first = page.take(7, NO_STAGES);
    assert.equal(page.state().busy, true);

    await page.take(8, NO_STAGES);
    await page.stop(4, NO_STAGES);
    assert.deepEqual(await page.open(GOOD_FORM, NO_STAGES), { problems: null, opened: false });
    await page.getTestMoney();
    page.changeWallet();
    assert.deepEqual(calls.take, [{ receiver: ME, number: 7 }]);
    assert.deepEqual([calls.stop, calls.open], [[], []]);
    assert.deepEqual(page.state().wallet, { kind: 'connected', address: ME }, 'the wallet is not let go in the middle of its own action');

    finish({ ok: true, hash: REFERENCE });
    await first;
    assert.equal(page.state().busy, false);
    await settle();
    assert.deepEqual(asked().sort(), ['stream_count', 'streams_of', 'test XLM of me']);
  });
});

test('a form that the page refuses clears an earlier success, names each field and asks nothing', async () => {
  await withNetwork(async ({ asked }) => {
    const { page, calls } = await connected({ asked });
    await page.open(GOOD_FORM, NO_STAGES);
    await settle();
    asked();
    assert.equal(page.state().note.ok, true);

    // The next try has three wrong fields: the old "Your stream is open" must not stand beside them.
    const answer = await page.open({ receiver: ME, total: '300', count: '0', unit: 'days' }, NO_STAGES);
    assert.deepEqual(answer, { problems: { receiver: 'own-wallet', total: 'above-wallet', length: 'zero' }, opened: false });
    assert.equal(page.state().note, null);
    assert.equal(calls.open.length, 1, 'the wallet was not asked for a form that is wrong');
    assert.deepEqual(asked(), []);

    // The total is held against what the wallet holds, 250.5 test XLM: exactly that passes, one unit more does not.
    assert.equal((await page.open({ ...GOOD_FORM, total: '250.5000001' }, NO_STAGES)).problems.total, 'above-wallet');
    assert.deepEqual(await page.open({ ...GOOD_FORM, total: '250.5' }, NO_STAGES), { problems: null, opened: true });
  });
});

test('a new reading of the wallet’s test XLM that fails after a call keeps the last amount, so the form stays', async () => {
  await withNetwork(async ({ now, asked }) => {
    const { page } = await connected({ asked });
    now.account = 'unreachable';
    await page.take(7, NO_STAGES);
    await settle();
    assert.deepEqual(page.state().testMoney, { kind: 'held', amount: '250.5' });
    assert.equal(connectedWallet(page.state().wallet, page.state().testMoney).testMoney, '250.5');
  });
});

test('"Get test XLM" is one request for the connected wallet, then one new reading of its test XLM', async () => {
  await withNetwork(
    async ({ now, asked }) => {
      const funded = [];
      const page = streamWork(CONTRACT_ID, 'en', {
        ...asksThrough(ENDPOINTS),
        insidePreview: () => false,
        walletStatus: async () => ({ available: true }),
        connect: async () => ({ ok: true, address: ME }),
        fund: async (address) => {
          funded.push(address);
          return funded.length === 1 ? { ok: false, reason: 'busy' } : { ok: true, state: 'funded', hash: REFERENCE };
        },
      });
      page.load();
      await settle();
      await page.connect();
      await settle();
      asked();

      await page.getTestMoney();
      assert.deepEqual(page.state().funding, { ok: false, reason: 'busy' });
      await settle();
      assert.deepEqual(asked(), [], 'a refused request reads nothing again');

      now.account = 'funded';
      await page.getTestMoney();
      assert.deepEqual(page.state().funding, { ok: true, reference: REFERENCE });
      assert.equal(page.state().busy, false);
      await settle();
      assert.deepEqual(funded, [ME, ME]);
      assert.deepEqual(asked(), ['test XLM of me']);
      assert.deepEqual(page.state().testMoney, { kind: 'held', amount: '250.5' });
    },
    { account: 'none' },
  );
});

/* ------------------------------------------------------------------------ */
/* A stream that left the list                                              */
/* ------------------------------------------------------------------------ */

test('a stream that left the list is found by its number with one reading, and only when it is the wallet’s own', async () => {
  await withNetwork(
    async ({ now, asked }) => {
      const { page } = await connected({ asked });
      assert.equal(page.state().found, null);

      // Not a number, and a number that is in the list: nothing is asked.
      for (const typed of ['', 'seven', '0', '-3', '1.5', '4294967296']) {
        await page.find(typed);
        assert.deepEqual(page.state().found, { kind: 'not-a-number' }, typed);
      }
      await page.find(' 4 ');
      assert.deepEqual(page.state().found, { kind: 'listed', number: 4 });
      assert.deepEqual(asked(), []);

      // The receiver's own stream that 20 newer ones pushed out of the list.
      now.one = () => simulationSuccess(streamAnswer(2, OTHER, ME));
      const finding = page.find('2');
      assert.deepEqual(page.state().found, { kind: 'reading', number: 2 });
      await finding;
      assert.equal(page.state().found.kind, 'found');
      assert.deepEqual([page.state().found.stream.number, page.state().found.stream.receiver], [2, ME]);
      assert.deepEqual(asked(), ['stream']);

      // The largest number a stream can have is asked for; no stream has it.
      now.one = () => simulationError('Error(Contract, #904)');
      await page.find('4294967295');
      assert.deepEqual(page.state().found, { kind: 'none', number: 4_294_967_295 });
      // A stream between two other wallets is not shown.
      now.one = () => simulationSuccess(streamAnswer(3, OTHER, THIRD));
      await page.find('3');
      assert.deepEqual(page.state().found, { kind: 'not-yours', number: 3 });
      now.one = () => Promise.reject(new TypeError('fetch failed'));
      await page.find('5');
      assert.deepEqual(page.state().found, { kind: 'problem', number: 5, reason: 'unreachable' });
      assert.deepEqual(asked(), ['stream', 'stream', 'stream']);
    },
    { sent: [streamAnswer(4)] },
  );
});

test('a take from a found stream reads that stream once more, with the rest', async () => {
  await withNetwork(
    async ({ asked }) => {
      const { page, calls } = await connected({ asked });
      await page.find('2');
      asked();
      await page.take(2, NO_STAGES);
      await settle();
      assert.deepEqual(calls.take, [{ receiver: ME, number: 2 }]);
      assert.deepEqual(page.state().note.where, 2);
      assert.deepEqual(asked().sort(), ['stream', 'stream_count', 'streams_of', 'test XLM of me']);
      assert.equal(page.state().found.kind, 'found');

      // Another wallet connects: the found stream was the first wallet's, and goes with it.
      page.changeWallet();
      assert.equal(page.state().found, null);
    },
    { sent: [streamAnswer(4)], one: () => simulationSuccess(streamAnswer(2, OTHER, ME)) },
  );
});

test('"Check again" reads the streams and the contract once each, and shows a test network that was cleared meanwhile', async () => {
  await withNetwork(async ({ now, asked }) => {
    const { page } = await connected({ asked });
    page.checkStreams();
    assert.deepEqual(page.state().list, { kind: 'reading' });
    await settle();
    assert.deepEqual(asked().sort(), ['stream_count', 'streams_of']);
    assert.deepEqual(page.state().list, { kind: 'read', streams: [] });

    // The network does not answer for a moment: the count on screen stays, and the list says so.
    now.count = () => Promise.reject(new TypeError('fetch failed'));
    await page.take(7, NO_STAGES);
    await settle();
    assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'working', count: 3 });

    // The test network was cleared while the page was open: the contract is gone, and so is the list.
    now.count = () => simulationError('Error(Storage, MissingValue)');
    page.checkStreams();
    await settle();
    assert.deepEqual(contractView(CONTRACT_ID, page.state().counting), { kind: 'cleared' });
    assert.equal(page.state().list, null);
    assert.equal(page.state().note, null);
  });
});

/* ------------------------------------------------------------------------ */
/* The files that draw                                                      */
/* ------------------------------------------------------------------------ */

test('every change tells the page once it is made, and a part that left the page is told no more', async () => {
  await withNetwork(async () => {
    const { page } = work();
    let told = 0;
    const stop = page.subscribe(() => {
      told += 1;
    });
    const before = page.state();
    page.load();
    await settle();
    assert.ok(told > 0 && page.state() !== before, 'a change is a new state');
    assert.ok(Object.isFrozen(page.state()));
    stop();
    const quiet = told;
    await page.connect();
    await settle();
    assert.equal(told, quiet);
  });
});

test('the files that draw the page ask nothing themselves and hold no timer', () => {
  const source = (file) => readFileSync(new URL(`../app/${file}`, import.meta.url), 'utf8');
  /** The names a file takes from `module` to use, not only as types. */
  const usedFrom = (text, module) =>
    [...text.matchAll(/^import (type )?\{([^}]*)\} from '([^']*)';$/gm)]
      .filter((found) => found[1] === undefined && found[3].endsWith(module))
      .flatMap((found) => found[2].split(',').map((name) => name.trim()).filter((name) => name !== '' && !name.startsWith('type ')));
  const drawing = ['page.tsx', 'stream-area.tsx', 'stream-actions.tsx', 'stream-card.tsx', 'stream-find.tsx', 'stream-form.tsx', 'stream-guide.tsx', 'wallet-card.tsx'];
  for (const file of drawing) {
    const text = source(file);
    // Only `stream-work.ts` reaches the network and the wallet. A file that draws may take a constant, never a call.
    assert.deepEqual(usedFrom(text, '/lib/stellar/stream.ts').filter((name) => name !== 'MOST_LISTED'), [], file);
    for (const module of ['/lib/stellar/horizon.ts', '/lib/stellar/friendbot.ts', '/lib/stellar/contract.ts', '/lib/stellar/fundraiser.ts']) {
      assert.deepEqual(usedFrom(text, module), [], `${file} takes a call from ${module}`);
    }
    assert.deepEqual(usedFrom(text, '/lib/stellar/freighter.ts').filter((name) => name !== 'insideTellopPreview'), [], file);
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(text), `${file} reaches the network by itself`);
    assert.ok(!/\bset(?:Interval|Timeout)\s*\(|requestAnimationFrame/.test(text), `${file} holds a timer`);
  }
  // The checks above do fire.
  assert.deepEqual(usedFrom("import { MOST_LISTED, readStream } from '../lib/stellar/stream.ts';\nimport type { Stream } from '../lib/stellar/stream.ts';", '/lib/stellar/stream.ts'), ['MOST_LISTED', 'readStream']);
  // The two timers the page has only move a clock: neither file can ask anything.
  for (const file of ['stream-clock.ts', 'stream-example.tsx']) {
    const text = source(file);
    assert.equal([...text.matchAll(/\bsetInterval\s*\(/g)].length, 1, file);
    assert.ok(!text.includes('lib/stellar/') && !/\bfetch\s*\(/.test(text), `${file} could ask the network on its timer`);
    assert.ok(!/from '\.\/stream-work\.ts';/.test(text.replace(/^import type .*$/gm, '')), `${file} could ask the page to read on its timer`);
  }
});
