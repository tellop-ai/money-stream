import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Stream } from '../lib/stellar/stream.ts';

import { counterNumber, counterParts, lengthWords, standingNote, standingWords, streamFigures, takenPercent, testXlmWords } from './stream-view.ts';
import type { StreamFigures, StreamRole } from './stream-view.ts';

/**
 * One stream, drawn around its channel: the counter of what has unlocked, the
 * sender at the channel's left end and the receiver at its right end, the
 * channel itself, its length and the time left under it, the stream's
 * amounts and where it stands.
 *
 * The channel is two of the kit's progress pieces, one over the other: the
 * unlocked part of the total, and over it the part the receiver already took.
 *
 * The counter is written twice. `stream-counter-digits` is the number as one
 * text, which a screen reader reads and which is out of sight; beside it,
 * hidden from a screen reader, the same number is drawn in two sizes.
 *
 * It asks nothing of the network. `at` is the network's clock in seconds, and
 * the page moves it on once a second, so the counter is worked out here from
 * the stream's start, length and total (`stream-view.ts`). The buttons are the
 * caller's: `actions` gets the figures and draws what the wallet may press.
 */
export function StreamCard(props: {
  readonly locale: Locale;
  readonly stream: Stream;
  readonly at: number;
  /** The connected wallet's part in the stream; `null` for the example. */
  readonly role: StreamRole | null;
  /** Who sends and who receives, in words: "You", a short address or an example name. */
  readonly senderWords: string;
  readonly receiverWords: string;
  /** The example stream: marked as one, and never on the network. */
  readonly example?: boolean;
  readonly actions?: (figures: StreamFigures) => ReactNode;
}) {
  const { locale, stream, role } = props;
  const figures = streamFigures(stream, props.at, role);
  const note = standingNote(figures.standing, locale);
  const counter = counterParts(figures.unlocked, locale);
  const title = props.example === true ? t('stream.example.title', locale) : t('stream.card.title', locale, { number: String(stream.number) });

  return (
    <Card className="stream-panel stream-card shadow-sm" data-standing={figures.standing}>
      <CardHeader className="stream-card-head">
        <CardTitle>
          {/* The example stands alone on the page; a wallet's stream is one of the list under "Your streams". */}
          {props.example === true ? <h2 className="stream-panel-title">{title}</h2> : <h3 className="stream-panel-title">{title}</h3>}
        </CardTitle>
        <div className="stream-badges">
          {props.example === true ? <Badge variant="secondary">{t('stream.example.badge', locale)}</Badge> : null}
          {role === 'sender' ? <Badge variant="outline">{t('stream.card.youSend', locale)}</Badge> : null}
          {role === 'receiver' ? <Badge variant="outline">{t('stream.card.youReceive', locale)}</Badge> : null}
          <Badge className="stream-standing" variant={figures.standing === 'running' ? 'default' : 'secondary'}>
            {standingWords(figures.standing, locale)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="stream-card-body">
        <div className="stream-counter">
          <p className="stream-counter-label">{t('stream.card.unlocked', locale)}</p>
          <p className="stream-counter-number">
            <span className="stream-counter-digits">{counterNumber(figures.unlocked, locale)}</span>
            <span aria-hidden="true" className="stream-counter-drawn">
              <span>{counter.whole}</span>
              <span className="stream-counter-decimals">{counter.decimals}</span>
            </span>{' '}
            <span className="stream-counter-unit">{t('stream.card.unit', locale)}</span>
          </p>
        </div>

        <div className="stream-channel">
          <p className="stream-end" data-end="sender">
            <span className="stream-end-label">{t('stream.card.sender', locale)}</span>{' '}
            <span className="stream-end-name" title={role === null ? undefined : stream.sender}>
              {props.senderWords}
            </span>
          </p>
          <div className="stream-track">
            <Progress aria-label={t('stream.card.progress', locale)} className="stream-bar" locale={locale} value={figures.percent} />
            <Progress aria-label={t('stream.card.taken', locale)} className="stream-bar-taken" locale={locale} value={takenPercent(stream)} />
          </div>
          <p className="stream-end" data-end="receiver">
            <span className="stream-end-label">{t('stream.card.receiver', locale)}</span>{' '}
            <span className="stream-end-name" title={role === null ? undefined : stream.receiver}>
              {props.receiverWords}
            </span>
          </p>
          <dl className="stream-times">
            <div>
              <dt>{t('stream.card.length', locale)}</dt>
              <dd>{lengthWords(stream.seconds, locale)}</dd>
            </div>
            {figures.standing === 'running' ? (
              <div>
                <dt>{t('stream.card.timeLeft', locale)}</dt>
                <dd>{lengthWords(figures.secondsLeft, locale)}</dd>
              </div>
            ) : null}
          </dl>
        </div>

        <dl className="stream-facts">
          <div data-part="taken">
            <dt>{t('stream.card.taken', locale)}</dt>
            <dd>{testXlmWords(stream.taken, locale)}</dd>
          </div>
          <div data-part="ready">
            <dt>{t('stream.card.ready', locale)}</dt>
            <dd>{testXlmWords(figures.ready, locale)}</dd>
          </div>
          {stream.stopped ? (
            <div>
              <dt>{t('stream.card.returned', locale)}</dt>
              <dd>{testXlmWords(stream.returned, locale)}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t('stream.card.total', locale)}</dt>
            <dd>{testXlmWords(stream.total, locale)}</dd>
          </div>
        </dl>

        {note === null ? null : <p className="stream-note">{note}</p>}
        {props.actions === undefined ? null : props.actions(figures)}
      </CardContent>
    </Card>
  );
}
