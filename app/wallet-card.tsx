'use client';

/**
 * The wallet card: the app's one wallet flow, the kit's own, drawn from what
 * the page knows (`stream-work.ts`). It shows whether Varial (formerly
 * Freighter) is here, connects it, says when it is set to another network,
 * shows its test XLM and offers free test XLM to a wallet that has none.
 *
 * Changed from the kit's card for this app:
 *  - the plain "send test XLM" form is gone: here test XLM moves as a stream;
 *  - the card only draws. What it knows and every question to the wallet or
 *    the network live in `stream-work.ts`, where the checks can run them;
 *  - a connected wallet can be let go ("Connect another wallet"), so that one
 *    person can try the sending and the receiving side with two accounts;
 *  - `useWait`, `WaitButton` and `testMoneyWords` are exported, so every
 *    wallet button on the page waits and reports the same way.
 */

import { CircleAlert, CircleCheck, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { balanceToStroops, explorerTxUrl, formatTestMoney } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';
import { shortAddress } from './stream-view.ts';
import type { Funding, TestMoney, WalletStanding } from './stream-work.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

const VARIAL_SITE = 'https://varialwallet.com/';

export function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  readonly busy: boolean;
  readonly variant?: 'outline' | 'secondary';
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button disabled={props.busy} onClick={props.onClick} type={props.type} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** How the last "Get test XLM" ended, with its link to Stellar Expert outside Tellop's preview. */
function FundingLine({ funding, locale }: { readonly funding: Funding; readonly locale: Locale }) {
  if (funding === null) return null;
  if (!funding.ok) {
    return (
      <p className="stream-change-words text-destructive" role="alert">
        <CircleAlert aria-hidden="true" />
        {problemWords(funding.reason, locale)}
      </p>
    );
  }
  const link = funding.reference !== null && !insideTellopPreview() ? explorerTxUrl(funding.reference) : null;
  return (
    <div className="stream-change">
      <p className="stream-change-words" role="status">
        <CircleCheck aria-hidden="true" />
        {t('wallet.funded', locale)}
      </p>
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

export function WalletCard(props: {
  readonly locale: Locale;
  readonly wallet: WalletStanding;
  /** The connected wallet's test XLM, as far as the page has read it. */
  readonly money: TestMoney;
  readonly funding: Funding;
  /** Whether a wallet action is underway anywhere on the page: the card's own buttons rest. */
  readonly busy: boolean;
  readonly onConnect: () => Promise<void>;
  readonly onChangeWallet: () => void;
  readonly onGetTestMoney: () => Promise<void>;
  readonly onReadTestMoney: () => void;
}) {
  const { locale, wallet, money } = props;
  const connectWait = useWait();
  const fundingWait = useWait();

  const connect = () =>
    void connectWait.run((onStage) => {
      onStage('connecting');
      return props.onConnect();
    });

  const getTestMoney = () =>
    void fundingWait.run((onStage) => {
      onStage('funding');
      return props.onGetTestMoney();
    });

  return (
    <Card className="stream-panel shadow-sm" data-stellar-wallet-panel="" data-wallet={wallet.kind}>
      <CardHeader className="stream-wallet-head">
        <Wallet aria-hidden="true" className="stream-wallet-icon" />
        <div className="stream-wallet-words">
          <CardTitle>
            <h2 className="stream-panel-title">{t('wallet.title', locale)}</h2>
          </CardTitle>
          <CardDescription>{t('stream.walletIntro', locale)}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {wallet.kind === 'checking' ? (
          <p className="stream-state-line stream-state-reading" role="status">
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {/* Inside Tellop's preview no wallet can run: the hint, and never a Connect button. */}
        {wallet.kind === 'preview' ? <p className="stream-notice">{problemWords('open-in-browser', locale)}</p> : null}

        {wallet.kind === 'missing' ? (
          <div className="stream-notice">
            <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            <div className="flex flex-wrap items-center gap-4">
              <Button disabled>{t('wallet.connect', locale)}</Button>
              <a className="text-sm underline underline-offset-4" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <p className="stream-change-words text-destructive" role="alert">
                <CircleAlert aria-hidden="true" />
                {problemWords(wallet.problem, locale)}
              </p>
            ) : null}
            <WaitButton busy={wallet.kind === 'connecting'} locale={locale} onClick={connect} wait={connectWait.wait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="stream-notice">
            <p className="m-0 font-bold" title={wallet.address}>
              {t('wallet.address', locale)}: {shortAddress(wallet.address)}
            </p>
            <p className="m-0" role="alert">
              {t('wallet.wrongNetwork', locale)}
            </p>
            <WaitButton busy={wallet.busy} locale={locale} onClick={connect} variant="outline" wait={connectWait.wait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="stream-tiles">
              <div>
                <dt>{t('wallet.address', locale)}</dt>
                <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              </div>
              <div>
                <dt>{t('wallet.balance', locale)}</dt>
                <dd>
                  {money.kind === 'held' ? testMoneyWords(money.amount, locale) : null}
                  {money.kind === 'none' ? testMoneyWords('0', locale) : null}
                  {money.kind === 'reading' ? (
                    <span className="font-normal text-muted-foreground" role="status">
                      {t('wallet.balanceReading', locale)}
                    </span>
                  ) : null}
                </dd>
              </div>
            </dl>

            <FundingLine funding={props.funding} locale={locale} />

            {money.kind === 'none' ? (
              <WaitButton busy={props.busy} locale={locale} onClick={getTestMoney} wait={fundingWait.wait}>
                {t('wallet.getTestMoney', locale)}
              </WaitButton>
            ) : null}

            {money.kind === 'unread' ? (
              <div className="flex flex-col items-start gap-3">
                <p className="stream-change-words text-destructive" role="alert">
                  <CircleAlert aria-hidden="true" />
                  {problemWords(money.reason, locale)}
                </p>
                <Button onClick={props.onReadTestMoney} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}

            <div className="stream-wallet-other">
              <p className="stream-fine">{t('stream.wallet.otherSide', locale)}</p>
              <Button disabled={props.busy} onClick={props.onChangeWallet} variant="outline">
                {t('stream.wallet.change', locale)}
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
