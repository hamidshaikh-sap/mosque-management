'use client';
import { useState } from 'react';
import type { InfiniteData, UseInfiniteQueryResult, UseQueryResult } from '@tanstack/react-query';
import { CaseEntryInput } from '@mosque/contracts';
import { CARE_ENTRIES } from '@mosque/domain';
import { NAMES } from '@/i18n/names';
import { useNow } from '@/lib/community';
import { useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  callIsSafe,
  ENTRY,
  OUTCOME,
  RESULT,
  VOICE,
  type CaseEntry,
  type CaseFile,
} from '@/lib/staff-care';
import { useStaffForm } from '@/lib/staff-form';
import { momentText, spanText } from '@/lib/staff-time';
import { PhoneLink } from '../public/phone';
import { AreaField, Buttons, ChoiceField, Empty, Loaded, More, Note, Panel } from './kit';

/** The first thing on the page: whether a call is safe at this moment. */
export function SafeToCall({ file, query }: { file: CaseFile; query: UseQueryResult<CaseFile> }) {
  const { from, until } = file.safety;
  const safe = callIsSafe(file.safety, query.dataUpdatedAt, useNow());
  return (
    <Panel
      title={safe ? 'It is safe to call now' : 'Do not call now'}
      tone={safe ? 'plain' : 'alert'}
    >
      {safe ? (
        <>
          <p>Until {momentText(until)}.</p>
          <PhoneLink number={file.phone} />
        </>
      ) : safe === null ? (
        <>
          <p>This page could not check whether a call is safe at this moment.</p>
          <button
            type="button"
            className="button my-3"
            aria-disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? 'Loading…' : 'Check again'}
          </button>
        </>
      ) : (
        <>
          <p>Next safe time: {from && spanText(from, until)}.</p>
          <details className="mt-2">
            <summary className="min-h-11 cursor-pointer py-2 underline underline-offset-4">
              They asked me to call at another time
            </summary>
            <PhoneLink number={file.phone} />
          </details>
        </>
      )}
      <ul className="mt-3 list-disc space-y-1 ps-5">
        <li>
          Ask for <strong>{file.name}</strong>. Language: {NAMES[file.language]}.{' '}
          {VOICE[file.voice]}.
        </li>
        <li>If somebody else answers, do not say where you call from or why. Leave no message.</li>
        <li>If anybody is in danger now, the first call is 999.</li>
      </ul>
    </Panel>
  );
}

/** What was answered before, and why somebody looked at it again. */
export function EarlierAnswers({ file }: { file: CaseFile }) {
  if (!file.answers.length) return null;
  return (
    <Panel title="Earlier answers">
      <ul className="divide-y divide-line border-y border-line">
        {file.answers.map((a) => (
          <li key={a.decidedAt} className="py-3">
            <p className="font-semibold">
              {OUTCOME[a.outcome]}
              <span className="font-normal text-quiet">
                {' · '}
                {a.by}, {momentText(a.decidedAt)}
              </span>
            </p>
            <p className="my-1 max-w-2xl whitespace-pre-line">{a.reason}</p>
            <Told told={a.told} />
            {a.review && (
              <div className="mt-2 border-s-4 border-gold ps-3">
                <p className="font-semibold">
                  Review: {RESULT[a.review.result]}
                  <span className="font-normal text-quiet">
                    {' · '}
                    {a.review.by}, {momentText(a.review.decidedAt)}
                  </span>
                </p>
                <p className="max-w-2xl whitespace-pre-line">{a.review.reason}</p>
                {a.review.told !== null && <Told told={a.review.told} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const Told = ({ told }: { told: boolean }) => (
  <p className="text-[0.93em] text-quiet">
    {told ? 'They were told.' : 'They have not been told.'}
  </p>
);

type Entries = InfiniteData<{ items: CaseEntry[]; nextCursor: string | null }>;
export function CaseEntries({
  query,
  refresh,
  add,
}: {
  query: UseInfiniteQueryResult<Entries>;
  refresh: unknown[][];
  add: (body: Shape<'CaseEntryInput'>, key: string) => Promise<unknown>;
}) {
  const [writing, setWriting] = useState(false);
  return (
    <Panel title="Calls and notes">
      {writing ? (
        <Write add={add} refresh={refresh} onDone={() => setWriting(false)} />
      ) : (
        <button type="button" className="button button-main mb-4" onClick={() => setWriting(true)}>
          Write down a call or a note
        </button>
      )}
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length) return <Empty>Nothing is written down yet.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((e) => (
                  <li key={e.id} className="py-3">
                    <p>
                      <strong>{ENTRY[e.kind]}</strong>
                      <span className="text-[0.93em] text-quiet">
                        {' · '}
                        {e.by}, {momentText(e.writtenAt)}
                      </span>
                    </p>
                    {e.body && <p className="mt-1 max-w-2xl whitespace-pre-line">{e.body}</p>}
                  </li>
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function Write({
  add,
  refresh,
  onDone,
}: {
  add: (body: Shape<'CaseEntryInput'>, key: string) => Promise<unknown>;
  refresh: unknown[][];
  onDone: () => void;
}) {
  const keyFor = useDecisionKey();
  const send = useWrite((body: Shape<'CaseEntryInput'>) => add(body, keyFor(body)), {
    refresh,
    done: onDone,
  });
  const form = useStaffForm<{ kind: string; body: string }, Shape<'CaseEntryInput'>>(
    CaseEntryInput,
    { kind: '', body: '' },
    { refused: send.error, shape: ({ kind, body }) => ({ kind, body: body.trim() || null }) },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="mb-6"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <ChoiceField
        type="radio"
        legend="What happened"
        options={CARE_ENTRIES.map((k) => [k, ENTRY[k]] as const)}
        {...form.register('kind')}
        error={errors.kind && 'Choose one.'}
      />
      <div className="mb-4 max-w-2xl">
        <Note>
          Write only what the next volunteer needs. It cannot be changed later, and a reviewer can
          read it. Nobody else can.
        </Note>
      </div>
      <AreaField
        label="In a few words"
        optional={form.watch('kind') !== 'note'}
        rows={5}
        maxLength={2000}
        autoComplete="off"
        {...form.register('body')}
        error={errors.body?.message}
      />
      <Buttons act="Save it" send={send} onDone={onDone} />
    </form>
  );
}
