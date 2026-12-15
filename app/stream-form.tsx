'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { StreamStage } from '../lib/stellar/stream.ts';

import { LENGTH_UNITS, lengthProblemWords, receiverProblemWords, totalProblemWords, unitWords } from './stream-view.ts';
import type { LengthUnit, OpenFormProblems, OpenFormTyped } from './stream-view.ts';
import type { OpenAnswer } from './stream-work.ts';
import { WaitButton, testMoneyWords, useWait } from './wallet-card.tsx';

const NO_PROBLEMS: OpenFormProblems = Object.freeze({ receiver: null, total: null, length: null });

function isLengthUnit(value: string): value is LengthUnit {
  return (LENGTH_UNITS as readonly string[]).includes(value);
}

/**
 * The form that opens a stream: the receiver's wallet, the total of test XLM
 * and a length in minutes, hours or days. `open` (`stream-work.ts`) checks the
 * fields first, so a call the contract would refuse is never prepared, and
 * answers what is wrong with each field or whether the stream opened. The
 * form empties its fields after a success, and keeps them otherwise.
 */
export function OpenForm(props: {
  readonly locale: Locale;
  /** The connected wallet's test XLM, as the network writes it. */
  readonly testMoney: string;
  /** Whether another wallet action is underway: the button rests. */
  readonly busy: boolean;
  readonly open: (typed: OpenFormTyped, onStage: (stage: StreamStage) => void) => Promise<OpenAnswer>;
}) {
  const { locale, busy } = props;
  const ids = useId();
  const [receiver, setReceiver] = useState('');
  const [total, setTotal] = useState('');
  const [count, setCount] = useState('');
  const [unit, setUnit] = useState<LengthUnit>('minutes');
  const [problems, setProblems] = useState<OpenFormProblems>(NO_PROBLEMS);
  const { wait, run } = useWait();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setProblems(NO_PROBLEMS);
    const answer = await run((onStage) => props.open({ receiver, total, count, unit }, onStage));
    setProblems(answer.problems ?? NO_PROBLEMS);
    if (answer.opened) {
      setReceiver('');
      setTotal('');
      setCount('');
    }
  };

  return (
    <Card className="stream-panel shadow-sm">
      <CardHeader>
        <CardTitle>
          <h2 className="stream-panel-title">{t('stream.form.title', locale)}</h2>
        </CardTitle>
        <CardDescription>{t('stream.form.intro', locale)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="stream-form-fields" noValidate onSubmit={submit}>
          <Field className="stream-form-wide" data-invalid={problems.receiver !== null}>
            <FieldLabel htmlFor={`${ids}-receiver`}>{t('stream.form.receiver', locale)}</FieldLabel>
            <Input
              aria-invalid={problems.receiver !== null}
              autoCapitalize="characters"
              autoComplete="off"
              disabled={wait !== null}
              id={`${ids}-receiver`}
              onChange={(event) => setReceiver(event.target.value)}
              spellCheck={false}
              value={receiver}
            />
            <FieldDescription>{t('wallet.sendToHint', locale)}</FieldDescription>
            {problems.receiver === null ? null : <FieldError>{receiverProblemWords(problems.receiver, locale)}</FieldError>}
          </Field>

          <Field data-invalid={problems.total !== null}>
            <FieldLabel htmlFor={`${ids}-total`}>{t('stream.form.total', locale)}</FieldLabel>
            <Input
              aria-invalid={problems.total !== null}
              autoComplete="off"
              disabled={wait !== null}
              id={`${ids}-total`}
              inputMode="decimal"
              onChange={(event) => setTotal(event.target.value)}
              value={total}
            />
            <FieldDescription>{t('stream.form.totalHint', locale, { amount: testMoneyWords(props.testMoney, locale) })}</FieldDescription>
            {problems.total === null ? null : <FieldError>{totalProblemWords(problems.total, locale)}</FieldError>}
          </Field>

          <Field data-invalid={problems.length !== null}>
            <FieldLabel htmlFor={`${ids}-count`}>{t('stream.form.length', locale)}</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-invalid={problems.length !== null}
                autoComplete="off"
                className="stream-form-count"
                disabled={wait !== null}
                id={`${ids}-count`}
                inputMode="numeric"
                onChange={(event) => setCount(event.target.value)}
                value={count}
              />
              <NativeSelect
                aria-label={t('stream.form.unit', locale)}
                disabled={wait !== null}
                onChange={(event) => {
                  if (isLengthUnit(event.target.value)) setUnit(event.target.value);
                }}
                value={unit}
              >
                {LENGTH_UNITS.map((each) => (
                  <NativeSelectOption key={each} value={each}>
                    {unitWords(each, locale)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <FieldDescription>{t('stream.form.lengthHint', locale)}</FieldDescription>
            {problems.length === null ? null : <FieldError>{lengthProblemWords(problems.length, locale)}</FieldError>}
          </Field>

          <div className="stream-form-wide">
            <WaitButton busy={busy} locale={locale} type="submit" wait={wait}>
              {t('stream.form.open', locale)}
            </WaitButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
