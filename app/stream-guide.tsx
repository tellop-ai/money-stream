'use client';

import { Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

/**
 * "Not published yet": what the page shows until the person publishes the
 * app's contract from Tellop's Stellar page. It says what goes into the
 * contract's one value, the test money's address, and shows that address for
 * copying. `moneyAddress` comes from the kit's own constant, handed down by
 * the server page: it is never typed into this app's files.
 */
export function PublishGuide({ locale, moneyAddress }: { readonly locale: Locale; readonly moneyAddress: string }) {
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);

  const copy = async () => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(moneyAddress);
      setCopied('copied');
    } catch {
      // A browser that does not allow copying here: the address stays on screen to select by hand.
      setCopied('failed');
    }
  };

  return (
    <Card className="stream-panel stream-guide shadow-sm" data-stream-state="not-published">
      <CardContent className="stream-guide-body">
        <div className="stream-guide-lead">
          <h2 className="stream-panel-title">{t('stream.contract.notPublishedTitle', locale)}</h2>
          <p className="stream-guide-words">{t('stream.contract.notPublished', locale)}</p>
        </div>
        <ol className="stream-guide-steps">
          <li>{t('stream.guide.one', locale)}</li>
          <li>
            <p className="m-0">{t('stream.guide.two', locale)}</p>
            <div className="stream-guide-address">
              <p className="stream-fine">{t('stream.guide.moneyAddress', locale)}</p>
              <p className="stream-address">{moneyAddress}</p>
              <Button onClick={() => void copy()} variant="outline">
                <Copy aria-hidden="true" data-icon="inline-start" />
                {t('stream.guide.copy', locale)}
              </Button>
              <span className="stream-guide-copied" role="status">
                {copied === 'copied' ? t('stream.guide.copied', locale) : null}
                {copied === 'failed' ? t('stream.guide.copyFailed', locale) : null}
              </span>
            </div>
          </li>
          <li>{t('stream.guide.three', locale)}</li>
        </ol>
        <p className="stream-fine stream-guide-after">{t('stream.guide.after', locale)}</p>
      </CardContent>
    </Card>
  );
}
