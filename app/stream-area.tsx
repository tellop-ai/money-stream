'use client';

import { CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';
import { MOST_LISTED } from '../lib/stellar/stream.ts';
import type { Stream, StreamStage } from '../lib/stellar/stream.ts';

import { problemWords } from './stellar-problems.ts';
import { MissingMoneyLine, StreamActions } from './stream-actions.tsx';
import { StreamCard } from './stream-card.tsx';
import { useNetworkClock } from './stream-clock.ts';
import { StreamExample } from './stream-example.tsx';
import { StreamFinder } from './stream-find.tsx';
import { OpenForm } from './stream-form.tsx';
import { PublishGuide } from './stream-guide.tsx';
import { contractView, roleIn, shortAddress } from './stream-view.ts';
import type { ContractView } from './stream-view.ts';
import { connectedWallet, streamWork } from './stream-work.ts';
import type { ChangeNote, ConnectedWallet, FoundStream, StreamList } from './stream-work.ts';
import { WalletCard } from './wallet-card.tsx';

/**
 * The working part of the page, drawn: the contract's state, the wallet card,
 * the form that opens a stream and the connected wallet's streams. It also
 * places the page's two fixed parts, which `page.tsx` hands in: the opening
 * first and "How it works" last.
 *
 * This file only draws. What the page knows, and every question it asks the
 * network or the wallet, is in `stream-work.ts`; what shows is decided in
 * `stream-view.ts`. So this file calls nothing of `lib/stellar/` that reaches
 * the network and holds no timer (the counters' clock is `stream-clock.ts`):
 * a check in `tests/` reads it for both.
 */

/** The line that says how a wallet action ended, with its link to Stellar Expert outside Tellop's preview. */
export function ChangeLine({ note, locale }: { readonly note: ChangeNote | null; readonly locale: Locale }) {
  if (note === null) return null;
  const link = note.reference !== null && !insideTellopPreview() ? explorerTxUrl(note.reference) : null;
  return (
    <div className="stream-change">
      {note.ok ? (
        <p className="stream-change-words" role="status">
          <CircleCheck aria-hidden="true" />
          {note.words}
        </p>
      ) : (
        <p className="stream-change-words text-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          {note.words}
        </p>
      )}
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

/** The contract's state in words: how to publish it, that it is being read, that it works, or that it is gone. */
export function ContractPanel(props: {
  readonly locale: Locale;
  readonly view: ContractView;
  /** The test money's address, shown for copying before publishing. */
  readonly moneyAddress: string;
  readonly onCheckAgain: () => void;
}) {
  const { locale, view } = props;
  switch (view.kind) {
    case 'not-published':
      return <PublishGuide locale={locale} moneyAddress={props.moneyAddress} />;
    case 'reading':
      return (
        <p className="stream-state-line" data-stream-state="reading" role="status">
          {t('stream.contract.reading', locale)}
        </p>
      );
    case 'working':
      return (
        <p className="stream-state-line" data-stream-state="working">
          {t('stream.contract.working', locale, { count: String(view.count) })}
        </p>
      );
    case 'cleared':
      return (
        <Card className="stream-panel stream-guide shadow-sm" data-stream-state="cleared">
          <CardHeader>
            <CardTitle>
              <h2 className="stream-panel-title">{t('stream.contract.clearedTitle', locale)}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-4">
            <p className="stream-guide-words">{t('stream.contract.cleared', locale)}</p>
            <Button onClick={props.onCheckAgain} variant="outline">
              {t('wallet.checkAgain', locale)}
            </Button>
          </CardContent>
        </Card>
      );
    case 'problem':
      return (
        <div className="stream-notice stream-notice-problem" data-stream-state="problem">
          <p className="stream-change-words text-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            {problemWords(view.reason, locale)}
          </p>
          <Button onClick={props.onCheckAgain} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      );
  }
}

/** The connected wallet's streams, newest first, each with the buttons this wallet may press. */
export function WalletStreams(props: {
  readonly locale: Locale;
  readonly wallet: ConnectedWallet;
  readonly list: StreamList;
  /** How a search for a stream by its number stands; `null` before any. */
  readonly found: FoundStream | null;
  /** The network's clock in seconds, moved on by the page once a second. */
  readonly at: number;
  readonly busy: boolean;
  readonly note: ChangeNote | null;
  readonly onCheckAgain: () => void;
  readonly take: (number: number, onStage: (stage: StreamStage) => void) => Promise<void>;
  readonly stop: (number: number, onStage: (stage: StreamStage) => void) => Promise<void>;
  readonly find: (typed: string) => Promise<void>;
}) {
  const { locale, wallet, list } = props;
  const you = t('stream.card.you', locale);

  /** One of the wallet's streams with its buttons and the line of its last action. */
  const card = (stream: Stream) => {
    const role = roleIn(stream, wallet.address);
    return (
      <StreamCard
        actions={(figures) => (
          <>
            <StreamActions
              busy={props.busy}
              figures={figures}
              funded={wallet.testMoney !== null}
              locale={locale}
              missing={wallet.missing}
              stop={(onStage) => props.stop(stream.number, onStage)}
              take={(onStage) => props.take(stream.number, onStage)}
            />
            <ChangeLine locale={locale} note={props.note !== null && props.note.where === stream.number ? props.note : null} />
          </>
        )}
        at={props.at}
        locale={locale}
        receiverWords={role === 'receiver' ? you : shortAddress(stream.receiver)}
        role={role}
        senderWords={role === 'sender' ? you : shortAddress(stream.sender)}
        stream={stream}
      />
    );
  };

  return (
    <section aria-labelledby="stream-list-title" className="flex flex-col gap-4">
      <header className="stream-list-head">
        <h2 className="stream-section-title" id="stream-list-title">
          {t('stream.list.title', locale)}
        </h2>
        <Button disabled={props.busy || list.kind === 'reading'} onClick={props.onCheckAgain} variant="outline">
          {t('wallet.checkAgain', locale)}
        </Button>
      </header>
      <p className="stream-fine">{t('stream.list.most', locale, { most: String(MOST_LISTED) })}</p>

      {list.kind === 'reading' ? (
        <p className="stream-state-line stream-state-reading" role="status">
          {t('stream.list.reading', locale)}
        </p>
      ) : null}

      {list.kind === 'problem' ? (
        <div className="stream-notice stream-notice-problem">
          <p className="stream-change-words text-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            {problemWords(list.reason, locale)}
          </p>
        </div>
      ) : null}

      {list.kind === 'read' && list.streams.length === 0 ? (
        <div className="stream-empty">
          <span aria-hidden="true" className="stream-empty-channel" />
          <p className="m-0">{t('stream.list.empty', locale)}</p>
        </div>
      ) : null}

      {list.kind === 'read' && list.streams.length > 0 ? (
        <>
          <ul className="stream-list">
            {list.streams.map((stream) => (
              <li key={stream.number}>{card(stream)}</li>
            ))}
          </ul>
          <p className="stream-fine">{t('stream.list.counterNote', locale)}</p>
        </>
      ) : null}

      {/* A stream leaves a list only when the list is full, so the way back shows once a list may be. */}
      {list.kind === 'read' && list.streams.length >= MOST_LISTED ? (
        <>
          <p className="stream-fine">{t('stream.list.older', locale)}</p>
          <StreamFinder busy={props.busy} card={card} find={props.find} found={props.found} locale={locale} />
        </>
      ) : null}
    </section>
  );
}

export function StreamArea(props: {
  readonly locale: Locale;
  /** The published contract's address, or `null` before the person publishes it. */
  readonly contractId: string | null;
  /** The test money's address, from the kit's own constant: shown for copying before publishing. */
  readonly moneyAddress: string;
  /** The page's opening, placed first. */
  readonly intro?: ReactNode;
  /** "How it works", placed last. */
  readonly how?: ReactNode;
}) {
  const { locale } = props;
  const [work] = useState(() => streamWork(props.contractId, locale));
  const state = useSyncExternalStore(work.subscribe, work.state, work.state);
  const at = useNetworkClock(state.clock);

  useEffect(() => work.load(), [work]);

  const view = contractView(props.contractId, state.counting);
  const wallet = connectedWallet(state.wallet, state.testMoney);
  // The list is there only while a wallet is connected and the contract answers.
  const list = wallet === null ? null : state.list;

  // Which of the page's three shapes shows (the stylesheet places the parts by it): the publish steps as a band
  // under the opening, the example beside the opening, or the form and the wallet's own streams beside the controls.
  const layout = view.kind === 'not-published' ? 'unpublished' : wallet !== null && list !== null ? 'streams' : 'example';
  const panel = <ContractPanel locale={locale} moneyAddress={props.moneyAddress} onCheckAgain={work.checkContract} view={view} />;

  // The flow is drawn once, in one of two places, so the page is written in the order the eye meets it: the example
  // right after the opening, or the form and the wallet's own streams after the wallet card.
  const flow = (
    <div className="stream-flow">
      {wallet !== null && list !== null && wallet.testMoney !== null ? (
        <OpenForm busy={state.busy} locale={locale} open={work.open} testMoney={wallet.testMoney} />
      ) : null}
      {/* No form without test XLM: the line says why, and where to press. */}
      {wallet !== null && list !== null && wallet.testMoney === null && wallet.missing !== null ? (
        <div className="stream-notice">
          <MissingMoneyLine locale={locale} missing={wallet.missing} />
        </div>
      ) : null}
      <ChangeLine locale={locale} note={state.note !== null && state.note.where === 'form' ? state.note : null} />
      {wallet !== null && list !== null ? (
        <WalletStreams
          at={at ?? state.clock?.now ?? 0}
          busy={state.busy}
          find={work.find}
          found={state.found}
          list={list}
          locale={locale}
          note={state.note}
          onCheckAgain={work.checkStreams}
          stop={work.stop}
          take={work.take}
          wallet={wallet}
        />
      ) : (
        <>
          <StreamExample locale={locale} />
          {view.kind === 'working' ? <p className="stream-fine">{t('stream.needsWallet', locale)}</p> : null}
        </>
      )}
    </div>
  );

  return (
    <div className="stream-layout" data-layout={layout}>
      {props.intro === undefined ? null : <div className="stream-intro">{props.intro}</div>}

      {layout === 'streams' ? null : flow}

      {/* Before publishing, the contract's state is the publish steps: a band of its own, over the page's width. */}
      {view.kind === 'not-published' ? <div className="stream-band">{panel}</div> : null}

      <div className="stream-controls">
        {view.kind === 'not-published' ? null : panel}
        <WalletCard
          busy={state.busy}
          funding={state.funding}
          locale={locale}
          money={state.testMoney}
          onChangeWallet={work.changeWallet}
          onConnect={work.connect}
          onGetTestMoney={work.getTestMoney}
          onReadTestMoney={work.readTestMoney}
          wallet={state.wallet}
        />
      </div>

      {layout === 'streams' ? flow : null}

      {props.how}
    </div>
  );
}
