/**
 * The app's calls to its `stream` contract (`lib/stellar/stream.ts`), against
 * the stand-in RPC service of `tests/fixtures/stellar/fake-network.mjs`.
 *
 * Held here: the count is one read-only read of `stream_count`; a wallet's
 * streams are one read of `streams_of(wallet)`, its sent list and its received
 * list answered together, newest first, with the network's time; one stream is one read of `stream(number)`; every answer's
 * shape is checked, each limit exactly on it and one past it; an open is
 * `open(sender, receiver, total, seconds)`, a take `take(number)` and a stop
 * `stop(number)`, each prepared for the one wallet that signs; a receiver that
 * is not a wallet is refused before the network is asked; the contract's
 * refusals 900 to 907, and the test money's 10, come back with their number
 * and each has a name; a take from a wallet that is not the receiver is
 * `needs-another-signature` before anything is signed; and a sent call keeps
 * its reference only where it is, or may be, on the network.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import {
  LONGEST_SECONDS,
  MOST_LISTED,
  STREAM_REFUSALS,
  openStream,
  prepareOpen,
  prepareStop,
  prepareTake,
  readStream,
  readStreamCount,
  readWalletStreams,
  sendSignedStreamCall,
  stopStream,
  streamRefusalName,
  takeFromStream,
} from '../lib/stellar/stream.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scI128,
  scU64,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

const SENDER = WALLET.publicKey();
const RECEIVER = FRIEND.publicKey();
const STRANGER = testAccount(4).publicKey();

/** The second the example streams start at, and one test XLM in stroops. */
const START = 1_800_000_000;
const XLM = BigInt(10_000_000);
const HOUR = 3_600;

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));
const scU32 = (value) => xdr.ScVal.scvU32(value);

/* ------------------------------------------------------------------------ */
/* Values as the contract answers them                                      */
/* ------------------------------------------------------------------------ */

/** A struct as the network gives it: a map with its field names as symbols, in order. */
function struct(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key] })),
  );
}

/** The fields of one stream as the contract answers them; `changes` replaces or adds fields, `undefined` removes one. */
function streamFields(number, changes = {}) {
  const fields = {
    number: scU32(number),
    sender: scAddress(SENDER),
    receiver: scAddress(RECEIVER),
    total: scI128(BigInt(60) * XLM),
    started: scU64(START),
    seconds: scU64(HOUR),
    taken: scI128(0),
    stopped: scBool(false),
    returned: scI128(0),
    ...changes,
  };
  for (const key of Object.keys(fields)) if (fields[key] === undefined) delete fields[key];
  return fields;
}

const streamAnswer = (number, changes) => struct(streamFields(number, changes));

/** A wallet's streams as `streams_of` answers them: the network's time, and the sent and the received list, each oldest first. */
function walletAnswer(sent, received = [], now = START + 90) {
  return struct({ now: scU64(now), sent: xdr.ScVal.scvVec(sent), received: xdr.ScVal.scvVec(received) });
}

/** A stream that `SENDER` receives from a stranger, as the contract answers it. */
const receivedAnswer = (number, changes) => streamAnswer(number, { sender: scAddress(STRANGER), receiver: scAddress(SENDER), ...changes });

/** The stream of {@link streamFields} as the library hands it to a page. */
function expectedStream(number, changes = {}) {
  return {
    number,
    sender: SENDER,
    receiver: RECEIVER,
    total: BigInt(60) * XLM,
    started: START,
    seconds: HOUR,
    taken: BigInt(0),
    stopped: false,
    returned: BigInt(0),
    ...changes,
  };
}

/** Answers each read-only simulation by the call it carries, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return typeof answer === 'function' ? answer(call) : simulationSuccess(answer);
  });
  return asked;
}

/* ------------------------------------------------------------------------ */
/* The count: the one reading a page makes as it loads                      */
/* ------------------------------------------------------------------------ */

test('the count is one read-only read of stream_count, checked for its shape', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { stream_count: scU32(12) });
    assert.deepEqual(await readStreamCount(CONTRACT_ID, ENDPOINTS), { ok: true, count: 12 });
    assert.equal(network.requests.length, 1);
    assert.equal(asked[0].contract, CONTRACT_ID);
    assert.equal(asked[0].source, READ_ONLY_SOURCE, 'a read is never sent from a person’s wallet');
    assert.equal(asked[0].signatures, 0);
    assert.deepEqual(asked[0].args, []);
  });
  for (const [answer, expected] of [
    [scU32(0), { ok: true, count: 0 }],
    [scU32(4_294_967_295), { ok: true, count: 4_294_967_295 }],
    [xdr.ScVal.scvI32(-1), { ok: false, reason: 'unexpected-answer' }],
    // A `u64` comes back as a `bigint`, not a number: not the contract this page expects.
    [scU64(3), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvString('12'), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvVoid(), { ok: false, reason: 'unexpected-answer' }],
  ]) {
    await withNetwork(async (network) => {
      answerReads(network, { stream_count: answer });
      assert.deepEqual(await readStreamCount(CONTRACT_ID, ENDPOINTS), expected);
    });
  }
});

test('a contract that no longer answers is named as such, and so is a network that cannot be reached', async () => {
  for (const read of [
    () => readStreamCount(CONTRACT_ID, ENDPOINTS),
    () => readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS),
    () => readStream(CONTRACT_ID, 1, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      // After the test network is cleared, nothing is at the contract's address.
      network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
      assert.deepEqual(await read(), { ok: false, reason: 'contract-not-found' });
    });
    await withNetwork(async (network) => {
      network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
      assert.deepEqual(await read(), { ok: false, reason: 'unreachable' });
    });
  }
  await withNetwork(async (network) => {
    assert.deepEqual(await readStreamCount('not a contract', ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* A wallet's streams                                                       */
/* ------------------------------------------------------------------------ */

test('a wallet’s streams are one read of streams_of, its two lists answered together, newest first, with the network’s time', async () => {
  await withNetwork(async (network) => {
    // Each list oldest first, as the contract keeps them: two the wallet sent (one of them stopped), two it receives.
    const sent = [streamAnswer(3, { taken: scI128(XLM) }), streamAnswer(8, { stopped: scBool(true), returned: scI128(BigInt(40) * XLM), taken: scI128(BigInt(20) * XLM) })];
    const received = [receivedAnswer(2), receivedAnswer(7, { seconds: scU64(LONGEST_SECONDS) })];
    const asked = answerReads(network, { streams_of: walletAnswer(sent, received, START + 1_234) });
    assert.deepEqual(await readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS), {
      ok: true,
      now: START + 1_234,
      streams: [
        expectedStream(8, { stopped: true, returned: BigInt(40) * XLM, taken: BigInt(20) * XLM }),
        expectedStream(7, { sender: STRANGER, receiver: SENDER, seconds: LONGEST_SECONDS }),
        expectedStream(3, { taken: XLM }),
        expectedStream(2, { sender: STRANGER, receiver: SENDER }),
      ],
    });
    assert.equal(network.requests.length, 1, 'one reading draws the whole list');
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.equal(asked[0].signatures, 0);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scAddress(SENDER)]));
  });
});

test('a wallet with no stream has an empty list, and each of the two lists holds at most twenty', async () => {
  const sentTo = (count) => Array.from({ length: count }, (_, at) => streamAnswer(at + 1));
  const receivedTo = (count) => Array.from({ length: count }, (_, at) => receivedAnswer(at + 101));
  await withNetwork(async (network) => {
    answerReads(network, { streams_of: walletAnswer([], [], START) });
    assert.deepEqual(await readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS), { ok: true, now: START, streams: [] });
  });
  assert.equal(MOST_LISTED, 20);
  for (const [sent, received] of [[MOST_LISTED - 1, 0], [MOST_LISTED, 0], [0, MOST_LISTED], [MOST_LISTED, MOST_LISTED]]) {
    await withNetwork(async (network) => {
      answerReads(network, { streams_of: walletAnswer(sentTo(sent), receivedTo(received)) });
      const reading = await readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS);
      assert.equal(reading.ok, true, `${sent} sent and ${received} received`);
      assert.equal(reading.streams.length, sent + received);
      assert.equal(reading.streams[0].number, received > 0 ? 100 + received : sent, 'the newest comes first');
    });
  }
  for (const [sent, received] of [[MOST_LISTED + 1, 0], [0, MOST_LISTED + 1]]) {
    await withNetwork(async (network) => {
      answerReads(network, { streams_of: walletAnswer(sentTo(sent), receivedTo(received)) });
      assert.deepEqual(await readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS), { ok: false, reason: 'unexpected-answer' }, `${sent} sent and ${received} received`);
    });
  }
});

test('a list that is not this wallet’s own, on the wrong side or not in order, is refused', async () => {
  const none = xdr.ScVal.scvVec([]);
  const refused = [
    // A stream between two other wallets.
    walletAnswer([streamAnswer(1, { sender: scAddress(STRANGER) })]),
    // A stream the wallet receives in its sent list, and one it sent in its received list.
    walletAnswer([receivedAnswer(1)]),
    walletAnswer([], [streamAnswer(1)]),
    // The same number twice, and a newer number before an older one.
    walletAnswer([streamAnswer(4), streamAnswer(4)]),
    walletAnswer([streamAnswer(5), streamAnswer(4)]),
    walletAnswer([], [receivedAnswer(5), receivedAnswer(4)]),
    // Not the answer's shape at all: the one list of an older contract too.
    xdr.ScVal.scvVec([streamAnswer(1)]),
    struct({ now: scU64(START) }),
    struct({ now: scU64(START), streams: none }),
    struct({ now: scU64(START), sent: none }),
    struct({ now: scU64(START), sent: none, received: none, more: scU32(1) }),
    struct({ now: scU32(7), sent: none, received: none }),
    struct({ now: scU64(START), sent: scU32(0), received: none }),
    struct({ now: scU64(START), sent: none, received: scU32(0) }),
    xdr.ScVal.scvVoid(),
  ];
  for (const answer of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { streams_of: answer });
      assert.deepEqual(await readWalletStreams(CONTRACT_ID, SENDER, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
  await withNetwork(async (network) => {
    for (const wallet of [CONTRACT_ID, SENDER.toLowerCase(), '', `${SENDER.slice(0, -1)}A`]) {
      assert.deepEqual(await readWalletStreams(CONTRACT_ID, wallet, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    assert.equal(network.requests.length, 0, 'a wallet that is not one is refused before the network is asked');
  });
});

/* ------------------------------------------------------------------------ */
/* One stream, and every field's shape                                      */
/* ------------------------------------------------------------------------ */

test('one stream is one read of stream(number), and a number no stream has is the contract’s 904', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { stream: streamAnswer(21) });
    assert.deepEqual(await readStream(CONTRACT_ID, 21, ENDPOINTS), { ok: true, stream: expectedStream(21) });
    assert.equal(network.requests.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scU32(21)]));
  });
  await withNetwork(async (network) => {
    answerReads(network, { stream: () => simulationError('Error(Contract, #904)') });
    assert.deepEqual(await readStream(CONTRACT_ID, 99, ENDPOINTS), { ok: false, reason: 'call-refused', code: 904 });
  });
  await withNetwork(async (network) => {
    // Another stream than the one asked for is not an answer to the question.
    answerReads(network, { stream: streamAnswer(22) });
    assert.deepEqual(await readStream(CONTRACT_ID, 21, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
  await withNetwork(async (network) => {
    for (const number of [0, -1, 1.5, 4_294_967_296, Number.NaN, '7']) {
      assert.deepEqual(await readStream(CONTRACT_ID, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    assert.equal(network.requests.length, 0, 'a number no stream can have is refused before the network is asked');
  });
});

test('every field of a stream is checked for its shape, each limit exactly on it and one past it', async () => {
  const total = BigInt(60) * XLM;
  const accepted = [
    [{}, {}],
    // The smallest and the largest length, and the smallest total.
    [{ seconds: scU64(1) }, { seconds: 1 }],
    [{ seconds: scU64(LONGEST_SECONDS) }, { seconds: LONGEST_SECONDS }],
    [{ total: scI128(1) }, { total: BigInt(1) }],
    // All of it taken; all of it returned by a stop in the opening second; the two parts adding up to the total.
    [{ taken: scI128(total) }, { taken: total }],
    [{ stopped: scBool(true), returned: scI128(total) }, { stopped: true, returned: total }],
    [
      { stopped: scBool(true), returned: scI128(total - XLM), taken: scI128(XLM) },
      { stopped: true, returned: total - XLM, taken: XLM },
    ],
    // A receiver that is a contract is a shape the contract allows; no wallet ever equals it.
    [{ receiver: scAddress(CONTRACT_ID) }, { receiver: CONTRACT_ID }],
    [{ started: scU64(0) }, { started: 0 }],
  ];
  for (const [changes, expected] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, { stream: streamAnswer(1, changes) });
      assert.deepEqual(
        await readStream(CONTRACT_ID, 1, ENDPOINTS),
        { ok: true, stream: expectedStream(1, expected) },
        JSON.stringify(Object.keys(changes)),
      );
    });
  }
  const refused = [
    { seconds: scU64(0) },
    { seconds: scU64(LONGEST_SECONDS + 1) },
    { seconds: scU32(HOUR) },
    { total: scI128(0) },
    { total: scI128(-1) },
    { total: scU32(600_000_000) },
    { taken: scI128(-1) },
    { taken: scI128(total + BigInt(1)) },
    { taken: scU32(0) },
    { returned: scI128(-1) },
    // Only a stop returns anything; and the taken and the returned parts never pass the total together.
    { returned: scI128(1) },
    { stopped: scBool(true), returned: scI128(total + BigInt(1)) },
    { stopped: scBool(true), returned: scI128(total), taken: scI128(1) },
    { stopped: scU32(1) },
    { started: scU32(5) },
    { started: scU64('9007199254740992') },
    { sender: xdr.ScVal.scvString('the sender') },
    { receiver: xdr.ScVal.scvVoid() },
    { receiver: scAddress(SENDER) },
    { number: scU64(1) },
    // A field too many, and a field too few.
    { memo: scU32(1) },
    { taken: undefined },
  ];
  for (const changes of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { stream: streamAnswer(1, changes) });
      assert.deepEqual(
        await readStream(CONTRACT_ID, 1, ENDPOINTS),
        { ok: false, reason: 'unexpected-answer' },
        JSON.stringify(Object.keys(changes)),
      );
    });
  }
  for (const answer of [xdr.ScVal.scvVec([scU32(1)]), scU32(1), xdr.ScVal.scvVoid()]) {
    await withNetwork(async (network) => {
      answerReads(network, { stream: answer });
      assert.deepEqual(await readStream(CONTRACT_ID, 1, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Preparing an open, a take and a stop                                     */
/* ------------------------------------------------------------------------ */

/** Answers the wallet's lookup and a successful simulation, recording what was simulated. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: entries });
  });
  return simulated;
}

test('an open is open(sender, receiver, total, seconds), prepared for the sender’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    const simulated = answerPrepare(network);
    const prepared = await prepareOpen(CONTRACT_ID, SENDER, RECEIVER, BigInt(25) * XLM, 2 * HOUR, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.equal(simulated[0].source, SENDER);
    const change = readBack(prepared.xdr);
    assert.equal(change.source, SENDER, 'the sender signs and pays the small fee');
    assert.equal(change.signatures.length, 0, 'nothing is signed here');
    const call = invocationOf(change);
    assert.equal(call.contract, CONTRACT_ID);
    assert.equal(call.name, 'open');
    assert.deepEqual(
      xdrOf(call.args),
      xdrOf([scAddress(SENDER), scAddress(RECEIVER), nativeToScVal(BigInt(250_000_000), { type: 'i128' }), scU64(7_200)]),
    );
  });
});

test('a receiver that is not a wallet, or a length that is not whole seconds, is refused before the network is asked', async () => {
  await withNetwork(async (network) => {
    for (const receiver of [CONTRACT_ID, RECEIVER.toLowerCase(), '', `${RECEIVER.slice(0, -1)}A`]) {
      assert.deepEqual(await prepareOpen(CONTRACT_ID, SENDER, receiver, XLM, HOUR, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    for (const seconds of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, '60']) {
      assert.deepEqual(await prepareOpen(CONTRACT_ID, SENDER, RECEIVER, XLM, seconds, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    for (const total of [10, '10', null]) {
      assert.deepEqual(await prepareOpen(CONTRACT_ID, SENDER, RECEIVER, total, HOUR, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    for (const number of [0, 1.5, 4_294_967_296]) {
      assert.deepEqual(await prepareTake(CONTRACT_ID, RECEIVER, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
      assert.deepEqual(await prepareStop(CONTRACT_ID, SENDER, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a take is take(number) for the receiver’s wallet, and a stop is stop(number) for the sender’s', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const prepared = await prepareTake(CONTRACT_ID, RECEIVER, 7, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const change = readBack(prepared.xdr);
    assert.equal(change.source, RECEIVER, 'the receiver signs and pays the small fee');
    assert.equal(change.signatures.length, 0);
    const call = invocationOf(change);
    assert.equal(call.name, 'take');
    assert.deepEqual(xdrOf(call.args), xdrOf([scU32(7)]));
  });
  await withNetwork(async (network) => {
    answerPrepare(network);
    const prepared = await prepareStop(CONTRACT_ID, SENDER, 4_294_967_295, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const change = readBack(prepared.xdr);
    assert.equal(change.source, SENDER);
    const call = invocationOf(change);
    assert.equal(call.name, 'stop');
    assert.deepEqual(xdrOf(call.args), xdrOf([scU32(4_294_967_295)]));
  });
});

test('the contract’s refusals 900 to 907 and the test money’s 10 come back with their number, and each has a name', async () => {
  const names = {
    900: 'total-not-positive',
    901: 'length-out-of-range',
    902: 'receiver-is-sender',
    903: 'not-enough-test-money',
    904: 'no-such-stream',
    905: 'nothing-ready',
    906: 'already-stopped',
    907: 'stream-is-over',
    10: 'not-enough-test-money',
  };
  assert.deepEqual({ ...STREAM_REFUSALS }, names);
  for (const code of Object.keys(names).map(Number)) {
    assert.equal(streamRefusalName(code), names[code]);
    for (const [label, prepare] of [
      ['open', () => prepareOpen(CONTRACT_ID, SENDER, RECEIVER, XLM, HOUR, ENDPOINTS)],
      ['take', () => prepareTake(CONTRACT_ID, SENDER, 1, ENDPOINTS)],
      ['stop', () => prepareStop(CONTRACT_ID, SENDER, 1, ENDPOINTS)],
    ]) {
      await withNetwork(async (network) => {
        answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
        assert.deepEqual(await prepare(), { ok: false, reason: 'call-refused', code }, `${label} ${code}`);
        assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
      });
    }
  }
  // A number the contract does not have, and things that are not numbers, have no name.
  for (const code of [899, 908, 9, 11, 0, '900', null, undefined, 'toString']) {
    assert.equal(streamRefusalName(code), undefined, String(code));
  }
});

test('a call on a stream whose record needs restoring is contract-archived, before anything is signed', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  for (const prepare of [
    () => prepareOpen(CONTRACT_ID, SENDER, RECEIVER, XLM, HOUR, ENDPOINTS),
    () => prepareTake(CONTRACT_ID, SENDER, 1, ENDPOINTS),
    () => prepareStop(CONTRACT_ID, SENDER, 1, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => ({ ...simulationSuccess(xdr.ScVal.scvVoid()), ...restore }) });
      assert.deepEqual(await prepare(), { ok: false, reason: 'contract-archived' });
    });
  }
});

/** An entry asking `address` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('a take from a wallet that is not the receiver, or a stop from one that is not the sender, never reaches the wallet', async () => {
  // The contract asks the stream's receiver to sign a take and its sender to sign a stop: from any
  // other wallet, that is another wallet's signature, which the connected wallet cannot give.
  for (const [label, signer, change] of [
    ['take', RECEIVER, (onStage) => takeFromStream(CONTRACT_ID, SENDER, 1, onStage, ENDPOINTS)],
    ['stop', STRANGER, (onStage) => stopStream(CONTRACT_ID, SENDER, 1, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { signatureEntries: (name, args) => [addressSignatureEntry(signer, name, args)] });
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'needs-another-signature', hash: null }, label);
      assert.deepEqual(stages, ['preparing'], `${label}: the wallet was never asked to approve`);
      assert.deepEqual(
        network.requests.map((request) => request.json.method),
        ['getLedgerEntries', 'simulateTransaction'],
      );
    });
  }
});

test('a prepared open, take or stop waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  for (const [label, change] of [
    ['open', (onStage) => openStream(CONTRACT_ID, SENDER, RECEIVER, XLM, HOUR, onStage, ENDPOINTS)],
    ['take', (onStage) => takeFromStream(CONTRACT_ID, SENDER, 1, onStage, ENDPOINTS)],
    ['stop', (onStage) => stopStream(CONTRACT_ID, SENDER, 1, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'wallet-missing', hash: null }, label);
      assert.deepEqual(stages, ['preparing', 'approving'], label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
  await withNetwork(async (network) => {
    // A call refused while it is prepared never asks the wallet, and works without a listener for its steps.
    answerPrepare(network, { simulate: () => simulationError('Error(Contract, #905)') });
    assert.deepEqual(await takeFromStream(CONTRACT_ID, SENDER, 1, undefined, ENDPOINTS), {
      ok: false,
      reason: 'call-refused',
      code: 905,
      hash: null,
    });
  });
});

/* ------------------------------------------------------------------------ */
/* Sending what the wallet signed                                           */
/* ------------------------------------------------------------------------ */

/** A take prepared against the stand-in and signed by the wallet, for the test network. */
async function signedTake() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup);
    const prepared = await prepareTake(CONTRACT_ID, SENDER, 1, ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(WALLET, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed call is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedTake();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedStreamCall(signedXdr, ENDPOINTS), { ok: true, hash });
    assert.equal(network.requests.filter((request) => request.json.method === 'sendTransaction').length, 1);
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number (someone took in the same moment): on the explorer too.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(905).toXDR('base64')] }),
    );
    assert.deepEqual(await sendSignedStreamCall(signedXdr, ENDPOINTS), { ok: false, reason: 'call-refused', code: 905, hash });
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedStreamCall(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedStreamCall(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedStreamCall('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});
