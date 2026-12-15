'use client';

import { useEffect, useState } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { EXAMPLE_STREAM, exampleAt } from '../lib/money-stream/example.ts';

import { StreamCard } from './stream-card.tsx';

/**
 * The example stream: what a person sees before a wallet is connected, in
 * Tellop's preview too. Its numbers are made up and nothing is asked of the
 * network. The counter runs from the moment the page opens; the first paint
 * is the same on the server and in the browser.
 */
export function StreamExample({ locale }: { readonly locale: Locale }) {
  const [at, setAt] = useState(() => exampleAt(0));

  useEffect(() => {
    const opened = Date.now();
    const timer = setInterval(() => setAt(exampleAt((Date.now() - opened) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="stream-example flex flex-col gap-3">
      <StreamCard
        at={at}
        example
        locale={locale}
        receiverWords={t('stream.example.receiver', locale)}
        role={null}
        senderWords={t('stream.example.sender', locale)}
        stream={EXAMPLE_STREAM}
      />
      <p className="stream-fine">{t('stream.example.note', locale)}</p>
    </div>
  );
}
