import { CircleStop, HandCoins, Send, Timer } from 'lucide-react';

import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { StreamArea } from './stream-area.tsx';

/**
 * The first page: Money Stream. A sender opens a stream of test XLM to another
 * wallet, it unlocks second by second, the receiver takes what is ready and
 * the sender may stop the rest. All of it on Stellar's test network.
 *
 * This file writes the page's two fixed parts, the opening (what the app is
 * and what it shows about Stellar) and "How it works" in four steps, and hands
 * both to the working part (`stream-area.tsx`), which places them: the opening
 * at the top of the left column, "How it works" under the streams.
 * Everything here draws with no wallet and no published contract: that is how
 * a person first sees it, in Tellop's preview.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page has
 * really drawn. Keep it on the outermost element of the first page.
 *
 * The contract's address comes only from its record, which Tellop writes when
 * the person publishes: this page reads the record on every request (never
 * imports it) and hands the address, or `null` before publishing, to the
 * working part. The test money's address for the "not published yet" guide is
 * the kit's own constant. The server reaches no network.
 */
export const dynamic = 'force-dynamic';

/** The opening: the test network's badge, the app's name and what it is, in a few short lines. */
function Opening({ locale }: { readonly locale: Locale }) {
  return (
    <header className="stream-opening">
      <Badge className="stream-network" variant="outline">
        {t('stellar.testNetwork', locale)}
      </Badge>
      <h1 className="stream-title">{t('app.title', locale)}</h1>
      <p className="stream-tagline">{t('app.tagline', locale)}</p>
      <p className="stream-lead">{t('stream.intro.what', locale)}</p>
      <p className="stream-lead">{t('stream.intro.stellar', locale)}</p>
      <p className="stream-fine">{t('stellar.testMoneyApp', locale)}</p>
    </header>
  );
}

/** "How it works": the four steps of a stream, one short sentence each. */
function HowItWorks({ locale }: { readonly locale: Locale }) {
  return (
    <section aria-labelledby="stream-how-title" className="stream-how">
      <h2 className="stream-section-title" id="stream-how-title">
        {t('stream.how.title', locale)}
      </h2>
      <ol className="stream-steps">
        <li>
          <Send aria-hidden="true" className="stream-step-icon" />
          <h3>{t('stream.how.openTitle', locale)}</h3>
          <p>{t('stream.how.open', locale)}</p>
        </li>
        <li>
          <Timer aria-hidden="true" className="stream-step-icon" />
          <h3>{t('stream.how.unlockTitle', locale)}</h3>
          <p>{t('stream.how.unlock', locale)}</p>
        </li>
        <li>
          <HandCoins aria-hidden="true" className="stream-step-icon" />
          <h3>{t('stream.how.takeTitle', locale)}</h3>
          <p>{t('stream.how.take', locale)}</p>
        </li>
        <li>
          <CircleStop aria-hidden="true" className="stream-step-icon" />
          <h3>{t('stream.how.stopTitle', locale)}</h3>
          <p>{t('stream.how.stop', locale)}</p>
        </li>
      </ol>
    </section>
  );
}

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('stream');
  const contractId = record.published ? record.contractId : null;

  return (
    <main className="stream-page" data-tellop-app-marker="ok">
      <div className="stream-shell">
        <StreamArea
          contractId={contractId}
          how={<HowItWorks locale={locale} />}
          intro={<Opening locale={locale} />}
          locale={locale}
          moneyAddress={TEST_MONEY_CONTRACT}
        />
      </div>
    </main>
  );
}
