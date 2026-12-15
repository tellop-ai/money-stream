/**
 * The Money Stream page drawn by React itself, on the server, from the real
 * components and the real locale files, in English and in Turkish.
 *
 * Held here: the first page says what the app is, then shows its working
 * part, then how it works, whether the person has published the contract or
 * not; with nothing published and no
 * wallet it shows a marked example with a counter and says how to publish,
 * with the test money's address from the kit's own constant; a published
 * contract shows as being read, working, gone with a cleared test network, or
 * in trouble, each in words; the wallet card draws each state of the wallet,
 * and never a Connect button inside Tellop's preview; the connected wallet's
 * streams show for each standing, with "Take what is ready" only for the
 * receiver and "Stop" only for the sender; the counter moves with the clock
 * alone; a wallet with no test XLM, or whose test XLM could not be read, rests
 * the buttons and says why; a full list offers "Find a stream by its number";
 * the open form names its fields; every control is a kit piece; no bare
 * message key reaches the page; and nothing is written to the console or
 * asked of the network while a first paint draws. What the page asks after
 * that is held in `tests/money-stream-work.test.mjs`.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does.
 *
 * The first page takes the project's language (`getLocale()`). It draws here
 * in a language this file pins, English and then Turkish, never the one in
 * `lib/i18n/language.json`: Tellop writes "tr" there for a person who reads
 * Turkish, and `tests/i18n.test.mjs` rewrites the file for a moment while the
 * other test files run beside it.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ID, FRIEND, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as `lib/i18n/index.js` reads it, in this file only: `inLanguage` sets it; English otherwise. */
const PINNED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.moneyStreamTestLanguage ?? 'en' }); }`,
)}`;

/** Runs `work` with the project's language pinned to `locale`. */
async function inLanguage(locale, work) {
  globalThis.moneyStreamTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.moneyStreamTestLanguage;
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: PINNED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: Page } = await import('../app/page.tsx');
const { ChangeLine, ContractPanel, StreamArea, WalletStreams } = await import('../app/stream-area.tsx');
const { StreamCard } = await import('../app/stream-card.tsx');
const { StreamFinder } = await import('../app/stream-find.tsx');
const { OpenForm } = await import('../app/stream-form.tsx');
const { WalletCard } = await import('../app/wallet-card.tsx');
const { loadContractRecord } = await import('../lib/stellar/server.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { counterNumber, lengthWords, refusalWords, shortAddress, testXlmWords } = await import('../app/stream-view.ts');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { EXAMPLE_STREAM, exampleAt } = await import('../lib/money-stream/example.ts');
const { TEST_MONEY_CONTRACT } = await import('../lib/stellar/deployment.ts');
const { MOST_LISTED } = await import('../lib/stellar/stream.ts');

const BOTH = ['en', 'tr'];
const START = 1_800_000_000;
const XLM = BigInt(10_000_000);
const HOUR = 3_600;
const ME = WALLET.publicKey();
const OTHER = FRIEND.publicKey();
const NOTHING = () => {};
const NO_ACTION = async () => {};

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** HTML text with its tags and entities taken out, for looking for words. */
function text(html) {
  return html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Message keys that reached the page as they are, because no word was found for them. */
function bareKeys(html) {
  return Object.keys(MESSAGES.en).filter((key) => text(html).includes(key));
}

/** Controls written by hand: the kit's own pieces carry `data-slot`. */
function plainControls(html) {
  return [...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*>/g)].map((match) => match[0]).filter((tag) => !/data-slot=/.test(tag));
}

/** The buttons on the page: their words, and whether each rests. */
function buttons(html) {
  return [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)].map((match) => ({ words: text(match[2]).trim(), resting: /\sdisabled(?:=|\s|$)/.test(match[1]) }));
}

/** Checks that hold for anything the app draws. */
function assertWellDrawn(html, locale) {
  assert.deepEqual(bareKeys(html), [], `${locale}: a message key reached the page`);
  assert.deepEqual(plainControls(html), [], `${locale}: a control is not the kit's`);
  assert.ok(!/style="[^"]*(?:#[0-9a-f]{3,8}|rgb)/i.test(html), `${locale}: a colour was written into the page`);
}

/** A stream of 36 test XLM over one hour that this wallet sends; `changes` replaces fields. */
function stream(changes = {}) {
  return { number: 7, sender: ME, receiver: OTHER, total: BigInt(36) * XLM, started: START, seconds: HOUR, taken: BigInt(0), stopped: false, returned: BigInt(0), ...changes };
}

const FUNDED = Object.freeze({ address: ME, testMoney: '9999.5', missing: null });
const NOT_FUNDED = Object.freeze({ address: ME, testMoney: null, missing: 'none' });

/** The connected wallet's streams drawn at `at`; `changes` replaces inputs. */
function drawStreams(locale, streams, at, changes = {}) {
  return draw(
    createElement(WalletStreams, {
      at,
      busy: false,
      find: NO_ACTION,
      found: null,
      list: { kind: 'read', streams },
      locale,
      note: null,
      onCheckAgain: NOTHING,
      stop: NO_ACTION,
      take: NO_ACTION,
      wallet: FUNDED,
      ...changes,
    }),
  );
}

test('the pinned language is the one the first page reads, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

test('the first page says what the app is, shows its working part and closes with how it works, whether the contract is published or not', async () => {
  // The page reads the app's real publish record. Tellop writes that record when the person publishes, so this
  // test must hold on both sides of it: what follows the record is asked of the record, never taken for granted.
  const published = (await loadContractRecord('stream')).published;
  for (const locale of BOTH) {
    const html = await inLanguage(locale, async () => draw(await Page()));
    const page = text(html);
    assertWellDrawn(html, locale);
    // Tellop looks for the marker on the page's outermost element.
    assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/, locale);
    assert.equal([...html.matchAll(/data-tellop-app-marker/g)].length, 1, locale);
    // What the app is, what it shows about Stellar, and that the money is test money.
    for (const key of ['stellar.testNetwork', 'app.title', 'app.tagline', 'stream.intro.what', 'stream.intro.stellar', 'stellar.testMoneyApp']) {
      assert.ok(page.includes(t(key, locale)), `${locale}: ${key}`);
    }
    assert.match(html, new RegExp(`<h1[^>]*>${t('app.title', locale)}</h1>`), locale);
    // The opening stands first: the app's name and its few lines come before anything of the working part.
    const opening = ['app.title', 'app.tagline', 'stream.intro.what', 'stream.intro.stellar', 'stellar.testMoneyApp'].map((key) => page.indexOf(t(key, locale)));
    assert.deepEqual([...opening].sort((a, b) => a - b), opening, `${locale}: the opening is out of order`);
    // The working part follows the opening: the contract's state, the wallet card, the example.
    const state = /data-stream-state="([a-z-]+)"/.exec(html);
    assert.equal(state?.[1], published ? 'reading' : 'not-published', `${locale}: the contract's state does not follow its record`);
    assert.ok(html.indexOf('data-stream-state=') > html.indexOf('</h1>'), `${locale}: the working part comes before the app's name`);
    assert.ok(page.includes(t('wallet.checking', locale)) && page.includes(t('stream.example.title', locale)), locale);
    for (const key of ['wallet.checking', 'stream.example.title']) {
      assert.ok(page.indexOf(t(key, locale)) > opening[4], `${locale}: ${key} stands before the opening ends`);
    }
    // The page is written in the order the eye meets it, which is the order a screen reader reads: the example right
    // after the opening, then the contract's state and the wallet card.
    assert.ok(html.indexOf(t('stream.example.title', locale)) < html.indexOf('data-stream-state='), `${locale}: the example is written after the contract's state`);
    assert.ok(page.indexOf(t('stream.example.title', locale)) < page.indexOf(t('wallet.checking', locale)), `${locale}: the example is written after the wallet card`);
    // "How it works", in four steps, closes the page: after the example and its note.
    const how = page.indexOf(t('stream.how.title', locale));
    assert.ok(how > page.indexOf(t('stream.example.note', locale)), `${locale}: "How it works" comes before the example`);
    assert.ok(html.indexOf('data-stream-state=') < html.indexOf(t('stream.how.title', locale)), `${locale}: "How it works" comes before the working part`);
    const steps = ['stream.how.openTitle', 'stream.how.unlockTitle', 'stream.how.takeTitle', 'stream.how.stopTitle'].map((key) => page.indexOf(t(key, locale), how));
    assert.ok(steps.every((at) => at > how), locale);
    for (const key of ['stream.how.open', 'stream.how.unlock', 'stream.how.take', 'stream.how.stop']) assert.ok(page.includes(t(key, locale)), `${locale}: ${key}`);
    assert.deepEqual([...steps].sort((a, b) => a - b), steps, `${locale}: the steps are out of order`);
    // The page has one outline: one name, then a heading for each part.
    assert.equal([...html.matchAll(/<h1\b/g)].length, 1, `${locale}: more than one first heading`);
    assert.ok([...html.matchAll(/<h2\b/g)].length >= 3, `${locale}: the parts have no headings of their own`);
    assert.ok(!html.includes('stellar.expert'), `${locale}: a link to Stellar Expert on a first paint`);
    assert.ok(!page.includes(t('stream.form.open', locale)) && !page.includes(t('stream.list.title', locale)), `${locale}: wallet parts before a wallet`);
  }
});

test('with no wallet and nothing published, the working part says how to publish and shows a marked example', () => {
  for (const locale of BOTH) {
    const html = draw(createElement(StreamArea, { locale, contractId: null, moneyAddress: TEST_MONEY_CONTRACT }));
    const page = text(html);
    assertWellDrawn(html, locale);
    // Not published: what goes into the one value, with the test money's address for copying, and Tellop's own button.
    assert.match(html, /data-stream-state="not-published"/, locale);
    for (const key of ['stream.contract.notPublishedTitle', 'stream.contract.notPublished', 'stream.guide.one', 'stream.guide.two', 'stream.guide.three', 'stream.guide.copy', 'stream.guide.after']) {
      assert.ok(page.includes(t(key, locale)), `${locale}: ${key}`);
    }
    assert.ok(page.includes(TEST_MONEY_CONTRACT), `${locale}: the test money's address is not shown`);
    // The value is named as Tellop's Stellar page shows it, never by its name in the files.
    assert.ok(page.includes('“Money contract”'), `${locale}: the value is not named as Tellop shows it`);
    assert.ok(!page.includes('money_contract'), `${locale}: the value is named by its name in the files`);
    // The example: marked as one, with a counter, and no button to press.
    for (const key of ['stream.example.title', 'stream.example.badge', 'stream.example.note', 'stream.example.sender', 'stream.example.receiver', 'stream.card.unlocked']) {
      assert.ok(page.includes(t(key, locale)), `${locale}: ${key}`);
    }
    const unlocked = BigInt(100) * XLM / BigInt(3);
    assert.ok(page.includes(counterNumber(unlocked, locale)), `${locale}: the example's counter is not at its head start`);
    assert.ok(page.includes(testXlmWords(EXAMPLE_STREAM.total, locale)), locale);
    // The wallet card is still looking for Varial: no Connect yet, and never a link out on a first paint.
    assert.match(html, /data-wallet="checking"/, locale);
    assert.ok(page.includes(t('wallet.checking', locale)), locale);
    assert.deepEqual(buttons(html).map((button) => button.words), [t('stream.guide.copy', locale)], `${locale}: only the copy button is drawn`);
    assert.ok(!html.includes('stellar.expert'), `${locale}: a link to Stellar Expert on a first paint`);
  }
});

/** The wallet card drawn for one state of the wallet; `changes` replaces inputs. */
function drawWallet(locale, wallet, changes = {}) {
  return draw(
    createElement(WalletCard, {
      busy: false,
      funding: null,
      locale,
      money: { kind: 'reading' },
      onChangeWallet: NOTHING,
      onConnect: NO_ACTION,
      onGetTestMoney: NO_ACTION,
      onReadTestMoney: NOTHING,
      wallet,
      ...changes,
    }),
  );
}

test('the wallet card draws each state of the wallet, and never a Connect button inside Tellop\'s preview', () => {
  for (const locale of BOTH) {
    const connect = t('wallet.connect', locale);

    // Inside Tellop's preview: the one-line hint to open the app in the browser, and nothing to press.
    const preview = drawWallet(locale, { kind: 'preview' });
    assertWellDrawn(preview, locale);
    assert.ok(text(preview).includes(problemWords('open-in-browser', locale)), locale);
    assert.deepEqual(buttons(preview), [], `${locale}: a button inside the preview`);
    assert.ok(!preview.includes('<a '), `${locale}: a link inside the preview`);

    // No Varial in this browser: Connect rests, with the way to get Varial beside it.
    const missing = drawWallet(locale, { kind: 'missing' });
    assert.ok(text(missing).includes(problemWords('wallet-missing', locale)) && text(missing).includes(t('wallet.getFreighter', locale)), locale);
    assert.deepEqual(buttons(missing), [{ words: connect, resting: true }], locale);

    // Varial is here: Connect, and after a "no" in Varial the reason above it.
    assert.deepEqual(buttons(drawWallet(locale, { kind: 'ready', problem: null })), [{ words: connect, resting: false }], locale);
    const declined = drawWallet(locale, { kind: 'ready', problem: 'declined' });
    assert.ok(text(declined).includes(problemWords('declined', locale)) && /role="alert"/.test(declined), locale);
    assert.deepEqual(buttons(drawWallet(locale, { kind: 'connecting' })), [{ words: connect, resting: true }], locale);

    // Another network: it says so, offers to check again, and shows nothing of the wallet's test XLM.
    const elsewhere = drawWallet(locale, { kind: 'wrong-network', address: ME, busy: false }, { money: { kind: 'held', amount: '12.5' } });
    assert.ok(text(elsewhere).includes(t('wallet.wrongNetwork', locale)) && text(elsewhere).includes(shortAddress(ME)), locale);
    assert.deepEqual(buttons(elsewhere), [{ words: t('wallet.checkAgain', locale), resting: false }], locale);
    assert.ok(!text(elsewhere).includes(t('wallet.balance', locale)), `${locale}: test XLM of a wallet on another network`);

    // Connected: its address, what it holds, and the way to try the other side with another account.
    const change = { words: t('stream.wallet.change', locale), resting: false };
    const here = { kind: 'connected', address: ME };
    const held = drawWallet(locale, here, { money: { kind: 'held', amount: '12.5' } });
    assertWellDrawn(held, locale);
    for (const words of [shortAddress(ME), t('stellar.testMoney', locale, { amount: locale === 'tr' ? '12,5' : '12.5' }), t('stream.wallet.otherSide', locale)]) {
      assert.ok(text(held).includes(words), `${locale}: ${words}`);
    }
    assert.deepEqual(buttons(held), [change], locale);
    assert.ok(text(drawWallet(locale, here)).includes(t('wallet.balanceReading', locale)), locale);

    // No test XLM yet: "Get test XLM", and how the last try ended.
    const none = drawWallet(locale, here, { money: { kind: 'none' }, funding: { ok: false, reason: 'busy' } });
    assert.deepEqual(buttons(none), [{ words: t('wallet.getTestMoney', locale), resting: false }, change], locale);
    assert.ok(text(none).includes(problemWords('busy', locale)) && text(none).includes(t('stellar.testMoney', locale, { amount: '0' })), locale);
    const got = drawWallet(locale, here, { money: { kind: 'held', amount: '10000' }, funding: { ok: true, reference: 'cd'.repeat(32) } });
    assert.ok(text(got).includes(t('wallet.funded', locale)) && got.includes(`/tx/${'cd'.repeat(32)}"`), locale);

    // Its test XLM could not be read: the reason, and "Try again".
    const unread = drawWallet(locale, here, { money: { kind: 'unread', reason: 'unreachable' } });
    assert.ok(text(unread).includes(problemWords('unreachable', locale)), locale);
    assert.deepEqual(buttons(unread), [{ words: t('wallet.tryAgain', locale), resting: false }, change], locale);

    // While a wallet action is underway, the card's own buttons rest too.
    assert.ok(buttons(drawWallet(locale, here, { money: { kind: 'none' }, busy: true })).every((button) => button.resting), locale);
  }
});

test('no file of the app holds the test money\'s address: the page takes it from the kit', () => {
  for (const file of ['app/page.tsx', 'app/stream-area.tsx', 'app/stream-guide.tsx', 'app/stream-view.ts', 'lib/money-stream/example.ts', 'lib/i18n/locales/en.json', 'lib/i18n/locales/tr.json']) {
    assert.ok(!readFileSync(new URL(file, root), 'utf8').includes(TEST_MONEY_CONTRACT), file);
  }
  for (const locale of BOTH) {
    const other = `C${'A'.repeat(55)}`;
    const html = draw(createElement(ContractPanel, { locale, view: { kind: 'not-published' }, moneyAddress: other, onCheckAgain: NOTHING }));
    assert.ok(text(html).includes(other) && !html.includes(TEST_MONEY_CONTRACT), `${locale}: the guide shows an address it was not handed`);
  }
});

test('a published contract draws first as being read, with the example and nothing asked of the network', () => {
  for (const locale of BOTH) {
    const html = draw(createElement(StreamArea, { locale, contractId: CONTRACT_ID, moneyAddress: TEST_MONEY_CONTRACT }));
    const page = text(html);
    assertWellDrawn(html, locale);
    assert.match(html, /data-stream-state="reading"/, locale);
    assert.ok(page.includes(t('stream.contract.reading', locale)), locale);
    assert.ok(!page.includes(t('stream.contract.notPublishedTitle', locale)) && !page.includes(TEST_MONEY_CONTRACT), `${locale}: the publish guide after publishing`);
    assert.ok(page.includes(t('stream.example.title', locale)), locale);
    assert.deepEqual(buttons(html), [], locale);
  }
});

test('the contract\'s other states read in words: working, cleared, and a problem with the network', () => {
  for (const locale of BOTH) {
    const panel = (view) => draw(createElement(ContractPanel, { locale, view, moneyAddress: TEST_MONEY_CONTRACT, onCheckAgain: NOTHING }));

    const working = panel({ kind: 'working', count: 12 });
    assert.ok(text(working).includes(t('stream.contract.working', locale, { count: '12' })), locale);
    assert.deepEqual(buttons(working), [], locale);

    // A cleared test network is an ordinary state: it says so, says what to do, and offers to look again.
    const cleared = panel({ kind: 'cleared' });
    assertWellDrawn(cleared, locale);
    assert.match(cleared, /data-stream-state="cleared"/, locale);
    assert.ok(text(cleared).includes(t('stream.contract.clearedTitle', locale)) && text(cleared).includes(t('stream.contract.cleared', locale)), locale);
    assert.deepEqual(buttons(cleared), [{ words: t('wallet.checkAgain', locale), resting: false }], locale);
    assert.ok(!/role="alert"/.test(cleared), `${locale}: a cleared network is not an alarm`);

    const problem = panel({ kind: 'problem', reason: 'unreachable' });
    assert.ok(text(problem).includes(problemWords('unreachable', locale)), locale);
    assert.deepEqual(buttons(problem), [{ words: t('wallet.tryAgain', locale), resting: false }], locale);
  }
  // Tellop's own button, in each language's own words.
  assert.ok(MESSAGES.en['stream.contract.cleared'].includes('“Publish my app’s contract to the test network”'));
  assert.ok(MESSAGES.en['stream.guide.three'].includes('“Publish my app’s contract to the test network”'));
  assert.ok(MESSAGES.tr['stream.contract.cleared'].includes('“Sözleşmeyi test ağında yayımla”'));
  assert.ok(MESSAGES.tr['stream.guide.three'].includes('“Sözleşmeyi test ağında yayımla”'));
});

test('the wallet\'s streams read as being read, as a problem, and as none yet', () => {
  for (const locale of BOTH) {
    const reading = drawStreams(locale, [], START, { list: { kind: 'reading' } });
    assert.ok(text(reading).includes(t('stream.list.reading', locale)), locale);
    assert.deepEqual(buttons(reading), [{ words: t('wallet.checkAgain', locale), resting: true }], `${locale}: "Check again" rests while a reading is underway`);

    // The test network was cleared while the page was open: the kit's own words for it, and a way to look again.
    const gone = drawStreams(locale, [], START, { list: { kind: 'problem', reason: 'contract-not-found' } });
    assert.ok(text(gone).includes(problemWords('contract-not-found', locale)), locale);
    assert.deepEqual(buttons(gone), [{ words: t('wallet.checkAgain', locale), resting: false }], locale);

    const empty = drawStreams(locale, [], START);
    assertWellDrawn(empty, locale);
    assert.ok(text(empty).includes(t('stream.list.empty', locale)), locale);
    assert.ok(text(empty).includes(t('stream.list.most', locale, { most: String(MOST_LISTED) })), `${locale}: the list does not say how many streams it shows`);
    // A list with room has let nothing go: the way back to an older stream is not drawn yet.
    assert.ok(!text(empty).includes(t('stream.find.title', locale)) && !text(empty).includes(t('stream.list.older', locale)), locale);
    assert.ok(text(empty).includes(t('stream.list.title', locale)), locale);
  }
});

test('a running stream offers "Stop" to its sender only, and "Take what is ready" to its receiver only', () => {
  for (const locale of BOTH) {
    const check = { words: t('wallet.checkAgain', locale), resting: false };
    const quarter = START + HOUR / 4;

    const sent = drawStreams(locale, [stream()], quarter);
    const sentPage = text(sent);
    assertWellDrawn(sent, locale);
    assert.match(sent, /data-standing="running"/, locale);
    assert.deepEqual(buttons(sent), [check, { words: t('stream.stop', locale), resting: false }], locale);
    for (const words of [
      t('stream.card.title', locale, { number: '7' }),
      t('stream.card.youSend', locale),
      t('stream.standing.running', locale),
      t('stream.card.you', locale),
      shortAddress(OTHER),
      counterNumber(BigInt(9) * XLM, locale),
      testXlmWords(BigInt(36) * XLM, locale),
      lengthWords(HOUR, locale),
      lengthWords((HOUR * 3) / 4, locale),
      t('stream.list.counterNote', locale),
    ]) {
      assert.ok(sentPage.includes(words), `${locale}: ${words}`);
    }
    assert.ok(!sentPage.includes(t('stream.card.youReceive', locale)) && !sentPage.includes(t('stream.card.returned', locale)), locale);
    // The whole address is one hover away; the page itself shows the short one.
    assert.ok(sent.includes(`title="${OTHER}"`) && !sentPage.includes(OTHER), locale);

    const received = drawStreams(locale, [stream({ sender: OTHER, receiver: ME })], quarter);
    assert.deepEqual(buttons(received), [check, { words: t('stream.take', locale), resting: false }], locale);
    assert.ok(text(received).includes(t('stream.card.youReceive', locale)) && text(received).includes(shortAddress(OTHER)), locale);

    // On its very first second nothing is ready: a take would be refused, so the button is not drawn.
    assert.deepEqual(buttons(drawStreams(locale, [stream({ sender: OTHER, receiver: ME })], START)), [check], locale);
  }
});

test('the counter moves with the clock alone: the same stream, read once, counts on each second', () => {
  for (const locale of BOTH) {
    const counted = [0, 1, 2, 1_800, HOUR - 1, HOUR, HOUR + 500].map((passed) => {
      const html = drawStreams(locale, [stream()], START + passed);
      return /class="stream-counter-digits">([^<]*)</.exec(html)?.[1];
    });
    // 36 test XLM over an hour is 0.01 a second.
    const expected = ['0', '100000', '200000', '180000000', '359900000', '360000000', '360000000'].map((stroops) => counterNumber(BigInt(stroops), locale));
    assert.deepEqual(counted, expected, locale);
  }
});

test('a stream that ended, was stopped or is emptied says so, and offers only what the contract would take', () => {
  for (const locale of BOTH) {
    const check = { words: t('wallet.checkAgain', locale), resting: false };
    const late = START + HOUR * 3;

    // Ended: all of it is the receiver's. The sender has nothing to stop; the receiver takes.
    const endedSent = drawStreams(locale, [stream()], late);
    assert.match(endedSent, /data-standing="ended"/, locale);
    assert.ok(text(endedSent).includes(t('stream.standing.ended', locale)) && text(endedSent).includes(t('stream.standing.endedNote', locale)), locale);
    assert.ok(!text(endedSent).includes(t('stream.card.timeLeft', locale)), `${locale}: time left on a stream that ended`);
    assert.deepEqual(buttons(endedSent), [check], locale);
    assert.deepEqual(buttons(drawStreams(locale, [stream({ sender: OTHER, receiver: ME })], late)), [check, { words: t('stream.take', locale), resting: false }], locale);

    // Stopped a quarter in: 9 stay for the receiver and 27 returned to the sender.
    const stopped = stream({ stopped: true, returned: BigInt(27) * XLM });
    const stoppedSent = drawStreams(locale, [stopped], late);
    const stoppedPage = text(stoppedSent);
    assert.match(stoppedSent, /data-standing="stopped"/, locale);
    for (const words of [t('stream.standing.stopped', locale), t('stream.standing.stoppedNote', locale), t('stream.card.returned', locale), testXlmWords(BigInt(27) * XLM, locale), counterNumber(BigInt(9) * XLM, locale)]) {
      assert.ok(stoppedPage.includes(words), `${locale}: ${words}`);
    }
    assert.deepEqual(buttons(stoppedSent), [check], `${locale}: a stopped stream offers its sender nothing`);
    assert.deepEqual(buttons(drawStreams(locale, [{ ...stopped, sender: OTHER, receiver: ME }], late)), [check, { words: t('stream.take', locale), resting: false }], locale);

    // Emptied: nothing left for anyone.
    const emptied = drawStreams(locale, [{ ...stopped, sender: OTHER, receiver: ME, taken: BigInt(9) * XLM }], late);
    assert.match(emptied, /data-standing="emptied"/, locale);
    assert.ok(text(emptied).includes(t('stream.standing.emptiedNote', locale)), locale);
    assert.deepEqual(buttons(emptied), [check], locale);
  }
});

test('several streams draw newest first as handed over, each with its own number and its own line', () => {
  for (const locale of BOTH) {
    const note = { where: 4, ok: false, words: refusalWords({ reason: 'call-refused', code: 905 }, locale), reference: null };
    const html = drawStreams(locale, [stream({ number: 9 }), stream({ number: 4, sender: OTHER, receiver: ME }), stream({ number: 2 })], START + 600, { note });
    const page = text(html);
    const places = [9, 4, 2].map((number) => page.indexOf(t('stream.card.title', locale, { number: String(number) })));
    assert.ok(places.every((at) => at >= 0) && places[0] < places[1] && places[1] < places[2], locale);
    // The refusal's own words show once, under the stream it is about.
    const words = t('stream.refused.nothingReady', locale);
    assert.equal(page.split(words).length - 1, 1, locale);
    assert.ok(page.indexOf(words) > places[1] && page.indexOf(words) < places[2], locale);
    assert.match(html, /role="alert"/, locale);
  }
});

test('while a wallet action is underway, or the wallet has no test XLM, every stream button rests', () => {
  for (const locale of BOTH) {
    const both = [stream(), stream({ number: 8, sender: OTHER, receiver: ME })];
    const quarter = START + HOUR / 4;
    const busy = buttons(drawStreams(locale, both, quarter, { busy: true }));
    assert.equal(busy.length, 3, locale);
    assert.ok(busy.every((button) => button.resting), `${locale}: a button can be pressed while another action is underway`);

    const notFunded = drawStreams(locale, both, quarter, { wallet: NOT_FUNDED });
    assert.deepEqual(buttons(notFunded).filter((button) => !button.resting).map((button) => button.words), [t('wallet.checkAgain', locale)], locale);
    assert.equal(text(notFunded).split(t('stream.needsTestMoney', locale)).length - 1, 2, `${locale}: each resting button says where to get test XLM`);

    // The wallet's test XLM is still being read: the buttons rest, with no claim that it has none.
    const unknown = drawStreams(locale, both, quarter, { wallet: { address: ME, testMoney: null, missing: null } });
    assert.ok(buttons(unknown).slice(1).every((button) => button.resting), locale);
    assert.ok(!text(unknown).includes(t('stream.needsTestMoney', locale)) && !text(unknown).includes(t('stream.moneyUnread', locale)), locale);

    // It could not be read: the buttons rest, and each says so and where to press.
    const unread = drawStreams(locale, both, quarter, { wallet: { address: ME, testMoney: null, missing: 'unread' } });
    assert.ok(buttons(unread).slice(1).every((button) => button.resting), locale);
    assert.equal(text(unread).split(t('stream.moneyUnread', locale)).length - 1, 2, `${locale}: each resting button says that the test XLM could not be read`);
    assert.ok(t('stream.moneyUnread', locale).includes(`“${t('wallet.tryAgain', locale)}”`), `${locale}: the line names the card's own button`);
  }
});

test('a list that may have let a stream go offers "Find a stream by its number", and draws what was found', () => {
  for (const locale of BOTH) {
    const quarter = START + HOUR / 4;
    const check = { words: t('wallet.checkAgain', locale), resting: false };
    const find = { words: t('stream.find.action', locale), resting: false };
    const many = (count) => Array.from({ length: count }, (_, at) => stream({ number: count + 100 - at, stopped: true, returned: BigInt(36) * XLM }));

    // One stream short of a full list of 20: nothing can have left it.
    assert.ok(!text(drawStreams(locale, many(MOST_LISTED - 1), quarter)).includes(t('stream.find.title', locale)), locale);

    const full = drawStreams(locale, many(MOST_LISTED), quarter);
    assertWellDrawn(full, locale);
    for (const key of ['stream.list.older', 'stream.find.title', 'stream.find.number', 'stream.find.intro']) assert.ok(text(full).includes(t(key, locale)), `${locale}: ${key}`);
    assert.deepEqual(buttons(full), [check, find], locale);
    assert.match(full, /data-found="nothing"/, locale);
    const label = /<label\b[^>]*\bfor="([^"]+)"/.exec(full);
    assert.ok(label !== null && full.includes(`id="${label[1]}"`), `${locale}: the number's label names no field`);

    const found = (state, changes = {}) => drawStreams(locale, many(MOST_LISTED), quarter, { found: state, ...changes });
    assert.ok(text(found({ kind: 'not-a-number' })).includes(t('stream.find.notANumber', locale)), locale);
    assert.ok(text(found({ kind: 'listed', number: 104 })).includes(t('stream.find.listed', locale, { number: '104' })), locale);
    assert.ok(text(found({ kind: 'none', number: 999 })).includes(t('stream.find.none', locale, { number: '999' })), locale);
    assert.ok(text(found({ kind: 'not-yours', number: 5 })).includes(t('stream.find.notYours', locale, { number: '5' })), locale);
    assert.ok(text(found({ kind: 'problem', number: 5, reason: 'unreachable' })).includes(problemWords('unreachable', locale)), locale);
    const reading = found({ kind: 'reading', number: 3 });
    assert.ok(text(reading).includes(t('stream.find.reading', locale, { number: '3' })), locale);
    assert.deepEqual(buttons(reading), [check, { ...find, resting: true }], `${locale}: "Find" rests while a search is underway`);
    assert.deepEqual(buttons(found(null, { busy: true })).map((button) => button.resting), [true, true], locale);

    // Found: the receiver's own stream, with "Take what is ready" and the line of its last action under it.
    const note = { where: 3, ok: true, words: t('stream.took', locale), reference: null };
    const mine = found({ kind: 'found', stream: stream({ number: 3, sender: OTHER, receiver: ME }) }, { note });
    assert.match(mine, /data-found="found"/, locale);
    assert.deepEqual(buttons(mine), [check, find, { words: t('stream.take', locale), resting: false }], locale);
    const after = text(mine).slice(text(mine).indexOf(t('stream.find.title', locale)));
    for (const words of [t('stream.card.title', locale, { number: '3' }), t('stream.card.youReceive', locale), counterNumber(BigInt(9) * XLM, locale), t('stream.took', locale)]) {
      assert.ok(after.includes(words), `${locale}: ${words}`);
    }
  }
  // The finder alone is a kit field with its own label.
  const alone = draw(createElement(StreamFinder, { locale: 'en', found: null, busy: false, find: NO_ACTION, card: () => null }));
  assert.deepEqual(plainControls(alone), []);
});

test('the open form names its fields, what the wallet holds and the three units, and rests while busy', () => {
  for (const locale of BOTH) {
    const form = (busy) => draw(createElement(OpenForm, { locale, testMoney: '9999.5', busy, open: async () => ({ problems: null, opened: true }) }));
    const html = form(false);
    const page = text(html);
    assertWellDrawn(html, locale);
    for (const key of ['stream.form.title', 'stream.form.intro', 'stream.form.receiver', 'wallet.sendToHint', 'stream.form.total', 'stream.form.length', 'stream.form.lengthHint', 'stream.form.minutes', 'stream.form.hours', 'stream.form.days']) {
      assert.ok(page.includes(t(key, locale)), `${locale}: ${key}`);
    }
    assert.ok(page.includes(t('stream.form.totalHint', locale, { amount: t('stellar.testMoney', locale, { amount: locale === 'tr' ? '9.999,5' : '9,999.5' }) })), `${locale}: what the wallet holds`);
    assert.ok(html.includes(`aria-label="${t('stream.form.unit', locale)}"`), locale);
    // Each field's label is tied to its field.
    const labelled = [...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(labelled.length, 3, locale);
    for (const id of labelled) assert.ok(html.includes(`id="${id}"`), `${locale}: a label names a field that is not there`);
    assert.deepEqual(buttons(html), [{ words: t('stream.form.open', locale), resting: false }], locale);
    assert.deepEqual(buttons(form(true)), [{ words: t('stream.form.open', locale), resting: true }], locale);
    // No field asks for a date or a time, and none is a password.
    assert.ok(!/type="(?:date|datetime-local|time|password)"/.test(html), locale);
  }
});

test('how a wallet action ended reads as a status or an alert, with its reference outside the preview', () => {
  const reference = 'ab'.repeat(32);
  for (const locale of BOTH) {
    assert.equal(draw(createElement(ChangeLine, { locale, note: null })), '');

    const done = draw(createElement(ChangeLine, { locale, note: { where: 'form', ok: true, words: t('stream.opened', locale), reference } }));
    assert.ok(text(done).includes(t('stream.opened', locale)) && /role="status"/.test(done) && !/role="alert"/.test(done), locale);
    // Drawn here outside Tellop's preview, so the link to Stellar Expert shows, for the test network.
    assert.ok(done.includes(`href="https://stellar.expert/explorer/testnet/tx/${reference}"`), locale);
    assert.ok(text(done).includes(t('wallet.seeOnExplorer', locale)), locale);

    // Still on its way: the kit's own words, and the reference stays.
    const pending = draw(createElement(ChangeLine, { locale, note: { where: 7, ok: false, words: refusalWords({ reason: 'still-pending' }, locale), reference } }));
    assert.ok(text(pending).includes(problemWords('still-pending', locale)) && /role="alert"/.test(pending) && pending.includes(reference), locale);

    // Said no in the wallet: nothing reached the network, so there is nothing to link to.
    const declined = draw(createElement(ChangeLine, { locale, note: { where: 7, ok: false, words: refusalWords({ reason: 'declined' }, locale), reference: null } }));
    assert.ok(text(declined).includes(problemWords('declined', locale)) && !declined.includes('<a '), locale);
  }
});

test('the example card is marked, shows no wallet address and counts with its own clock', () => {
  for (const locale of BOTH) {
    const card = (elapsed) =>
      draw(
        createElement(StreamCard, {
          locale,
          stream: EXAMPLE_STREAM,
          at: exampleAt(elapsed),
          role: null,
          example: true,
          senderWords: t('stream.example.sender', locale),
          receiverWords: t('stream.example.receiver', locale),
        }),
      );
    const html = card(0);
    assert.ok(text(html).includes(t('stream.example.badge', locale)) && text(html).includes(t('stream.standing.running', locale)), locale);
    assert.ok(!/[GC][A-Z2-7]{55}/.test(html) && !/title="example-/.test(html), `${locale}: the example shows an address`);
    assert.deepEqual(buttons(html), [], locale);
    assert.notEqual(card(1), html, `${locale}: the example does not move`);
    // The channel is the kit's progress piece, told its value: a third of the total at the head start.
    assert.match(html, /role="progressbar"/, locale);
    assert.ok(html.includes(`aria-label="${t('stream.card.progress', locale)}"`), locale);
    assert.match(html, /aria-valuenow="33\.3"/, locale);
    // Over it, a second one marks the part already taken: 20 of the example's 100.
    assert.equal([...html.matchAll(/role="progressbar"/g)].length, 2, locale);
    assert.ok(html.includes(`aria-label="${t('stream.card.taken', locale)}"`), locale);
    assert.match(html, /aria-valuenow="20"/, locale);
    // The example stands alone on the page, so its title is a heading of the page's second rank.
    assert.match(html, new RegExp(`<h2[^>]*>${t('stream.example.title', locale)}</h2>`), locale);
    // The counter is written once as one text, which a screen reader reads, and drawn once in two sizes, which it skips.
    const unlocked = counterNumber(BigInt(100) * XLM / BigInt(3), locale);
    assert.equal(/class="stream-counter-digits">([^<]*)</.exec(html)?.[1], unlocked, locale);
    const drawn = /<span aria-hidden="true" class="stream-counter-drawn">(.*?)<\/span><\/span>/.exec(html)?.[1] ?? '';
    assert.equal(drawn.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ''), unlocked, `${locale}: the drawn counter is not the counter`);
    assert.equal([...html.matchAll(/stream-counter-drawn/g)].length, 1, locale);
    // The two ends of the channel: the sender before it and the receiver after it.
    const ends = [t('stream.example.sender', locale), 'role="progressbar"', t('stream.example.receiver', locale)].map((words) => html.indexOf(words));
    assert.ok(ends.every((at) => at >= 0) && ends[0] < ends[1] && ends[1] < ends[2], `${locale}: the channel is not between its two ends`);
  }
});
