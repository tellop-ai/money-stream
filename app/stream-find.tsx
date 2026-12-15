'use client';

import { CircleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Stream } from '../lib/stellar/stream.ts';

import { problemWords } from './stellar-problems.ts';
import type { FoundStream } from './stream-work.ts';

/**
 * "Find a stream by its number": the way back to a stream that left the
 * wallet's list. Each of a wallet's two lists keeps 20 streams, and a stream
 * that leaves one keeps its test XLM and still works by its number. The
 * search is one reading, on a press; the stream's own card is the caller's
 * (`card`), with the same buttons as in the list.
 */
export function StreamFinder(props: {
  readonly locale: Locale;
  readonly found: FoundStream | null;
  /** Whether a wallet action is underway: the button rests. */
  readonly busy: boolean;
  readonly find: (typed: string) => Promise<void>;
  readonly card: (stream: Stream) => ReactNode;
}) {
  const { locale, found } = props;
  const id = useId();
  const [typed, setTyped] = useState('');
  const number = found === null || found.kind === 'not-a-number' || found.kind === 'found' ? '' : String(found.number);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void props.find(typed);
  };

  return (
    <section aria-labelledby={`${id}-title`} className="stream-find" data-found={found === null ? 'nothing' : found.kind}>
      <h3 className="stream-find-title" id={`${id}-title`}>
        {t('stream.find.title', locale)}
      </h3>
      <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <Field data-invalid={found !== null && found.kind === 'not-a-number'}>
          <FieldLabel htmlFor={`${id}-number`}>{t('stream.find.number', locale)}</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-invalid={found !== null && found.kind === 'not-a-number'}
              autoComplete="off"
              className="stream-form-count"
              id={`${id}-number`}
              inputMode="numeric"
              onChange={(event) => setTyped(event.target.value)}
              value={typed}
            />
            <Button disabled={props.busy || (found !== null && found.kind === 'reading')} type="submit" variant="outline">
              {t('stream.find.action', locale)}
            </Button>
          </div>
          <FieldDescription>{t('stream.find.intro', locale)}</FieldDescription>
          {found !== null && found.kind === 'not-a-number' ? <FieldError>{t('stream.find.notANumber', locale)}</FieldError> : null}
        </Field>
      </form>

      {found !== null && found.kind === 'reading' ? (
        <p className="stream-state-line stream-state-reading" role="status">
          {t('stream.find.reading', locale, { number })}
        </p>
      ) : null}
      {found !== null && found.kind === 'listed' ? <p className="m-0 text-sm">{t('stream.find.listed', locale, { number })}</p> : null}
      {found !== null && found.kind === 'none' ? <p className="m-0 text-sm">{t('stream.find.none', locale, { number })}</p> : null}
      {found !== null && found.kind === 'not-yours' ? <p className="m-0 text-sm">{t('stream.find.notYours', locale, { number })}</p> : null}
      {found !== null && found.kind === 'problem' ? (
        <p className="stream-change-words text-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          {problemWords(found.reason, locale)}
        </p>
      ) : null}
      {found !== null && found.kind === 'found' ? props.card(found.stream) : null}
    </section>
  );
}
