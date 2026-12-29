'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { NoticeInput, TranslationInput } from '@mosque/contracts';
import {
  AreaField,
  CheckField,
  Confirm,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { Seal } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import { directionOf, NAMES, type Language } from '@/i18n/names';
import { api, ask, useDecisionKey, useMe, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { noticesKey, noticesQuery } from '@/lib/staff-queries';
import { momentOf, momentText, pickerValue } from '@/lib/staff-time';

type Notice = Shape<'Notice'>;
type Text = Notice['texts'][number];

export default function Notices() {
  const site = useSite();
  const notices = useInfiniteQuery(noticesQuery(site.mosqueId));
  const [writing, setWriting] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <>
      <PageHead
        title="Notices"
        action={
          site.may('content:draft') &&
          !writing && (
            <button
              type="button"
              className="button button-main"
              onClick={() => {
                setWriting(true);
                setSent(false);
              }}
            >
              Write a notice
            </button>
          )
        }
      >
        Every text needs a second person before visitors see it. Never write about someone’s health,
        money or family here.
      </PageHead>
      {sent && (
        <div className="mb-6">
          <Note tone="good">
            Sent for approval. Visitors see nothing until a second person approves it.
          </Note>
        </div>
      )}
      {writing && (
        <NewNotice
          onDone={(saved) => {
            setWriting(false);
            setSent(saved);
          }}
        />
      )}
      <Loaded query={notices}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          if (!items.length) return <Empty>No notices yet.</Empty>;
          return (
            <>
              {items.map((n) => (
                <OneNotice key={n.id} notice={n} />
              ))}
              <More query={notices} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

interface Typed {
  title: string;
  body: string;
  urgent: boolean;
  from: string;
  until: string;
  owner: string;
}
function NewNotice({ onDone }: { onDone: (saved: boolean) => void }) {
  const site = useSite();
  const me = useMe();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'NoticeInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/notices', {
          params: {
            path: { mosqueId: site.mosqueId },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [noticesKey(site.mosqueId)], done: () => onDone(true) },
  );
  const [start] = useState(() => pickerValue(Date.now()));
  const form = useStaffForm<Typed, Shape<'NoticeInput'>>(
    NoticeInput,
    { title: '', body: '', urgent: false, from: start, until: '', owner: me.displayName },
    {
      refused: send.error,
      shape: ({ from, until, ...rest }) => ({
        ...rest,
        validFrom: instantOf(from),
        validUntil: instantOf(until),
      }),
    },
  );
  const { errors } = form.formState;
  // The API names the moment it stores. The person typed into a box with another name.
  const moments = errors as Record<string, { message?: string } | undefined>;
  const [from, until] = form.watch(['from', 'until']);
  return (
    <Panel title="Write a notice in English">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Title"
          maxLength={120}
          {...form.register('title')}
          error={errors.title?.message}
        />
        <AreaField
          label="Text"
          rows={5}
          maxLength={2000}
          {...form.register('body')}
          error={errors.body?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <TextField
            type="datetime-local"
            label="Show from"
            {...form.register('from')}
            error={problemOf(from) ?? moments.validFrom?.message}
          />
          <TextField
            type="datetime-local"
            label="Show until"
            hint="It disappears by itself at this time."
            {...form.register('until')}
            error={problemOf(until) ?? moments.validUntil?.message}
          />
        </div>
        {instantOf(from) && instantOf(until) && (
          <p aria-live="polite" className="mb-4">
            Visitors see it from {momentText(instantOf(from) ?? '')} until{' '}
            {momentText(instantOf(until) ?? '')}.
          </p>
        )}
        <TextField
          label="Who is responsible for it"
          hint="Staff see this name. Visitors do not."
          maxLength={120}
          {...form.register('owner')}
          error={errors.owner?.message}
        />
        <CheckField
          label="Urgent"
          hint="Shown first, in red, and on hall screens."
          {...form.register('urgent')}
        />
        <Refusal error={send.error} />
        <div className="mt-3 flex flex-wrap gap-3">
          <Submit busy={send.isPending}>Send for approval</Submit>
          <button type="button" className="button" onClick={() => onDone(false)}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
const instantOf = (typed: string) => {
  const moment = momentOf(typed);
  return moment && 'instant' in moment ? moment.instant : undefined;
};
const problemOf = (typed: string) => {
  const moment = momentOf(typed);
  return moment && 'problem' in moment ? moment.problem : undefined;
};

function OneNotice({ notice }: { notice: Notice }) {
  const site = useSite();
  const [now] = useState(Date.now);
  const [open, setOpen] = useState<Language | null>(null);
  const ended = Date.parse(notice.validUntil) <= now;
  const english = notice.texts.find((t) => t.language === 'en');
  const missing = (Object.keys(NAMES) as Language[]).filter(
    (l) => !notice.texts.some((t) => t.language === l),
  );
  const closed = notice.status === 'withdrawn' || ended;
  const mayWrite = site.may('content:draft') && !closed;
  const down = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/notices/{noticeId}/withdrawal', {
          params: { path: { mosqueId: site.mosqueId, noticeId: notice.id } },
        }),
      ),
    { refresh: [noticesKey(site.mosqueId)] },
  );
  const state =
    notice.status === 'withdrawn'
      ? 'Taken down'
      : ended
        ? 'Ended'
        : notice.status === 'draft'
          ? 'Waiting for approval'
          : Date.parse(notice.validFrom) > now
            ? 'Approved, starts later'
            : 'Showing now';
  return (
    <article className="mb-6 rounded-md border border-line bg-white p-4 sm:p-5">
      <header className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-1">
        <h2 className="me-auto text-xl">{english?.title}</h2>
        <p className="flex items-center gap-2">
          {notice.urgent && <strong className="text-alert">Urgent ·</strong>}
          <Seal
            state={closed ? 'gone' : notice.status === 'approved' ? 'full' : 'half'}
            className={`size-4 ${closed ? 'text-quiet' : 'text-gold-ink'}`}
          />
          {state}
        </p>
      </header>
      <p className="mb-3 text-[0.93em] text-quiet">
        {momentText(notice.validFrom)} to {momentText(notice.validUntil)}. Responsible:{' '}
        {notice.owner}. First written by {notice.mine ? 'you' : notice.author}.
      </p>
      {notice.texts.map((text) =>
        open === text.language ? (
          <WriteText
            key={text.language}
            notice={notice}
            language={text.language}
            text={text}
            onDone={() => setOpen(null)}
          />
        ) : (
          <OneText
            key={text.language}
            notice={notice}
            text={text}
            closed={closed}
            {...(mayWrite && text.status === 'draft'
              ? { onWrite: () => setOpen(text.language) }
              : {})}
          />
        ),
      )}
      {open && missing.includes(open) && (
        <WriteText notice={notice} language={open} text={null} onDone={() => setOpen(null)} />
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {mayWrite &&
          missing
            .filter((l) => l !== open)
            .map((l) => (
              <button key={l} type="button" className="button" onClick={() => setOpen(l)}>
                Add <span lang={l}>{NAMES[l]}</span>
              </button>
            ))}
        {!closed && site.may('content:withdraw') && (
          <Confirm
            open="Take it down"
            title="Take this notice down?"
            act="Take it down now"
            busy={down.isPending}
            run={() => down.mutateAsync(undefined)}
          >
            <p>
              It disappears from phones and hall screens within a minute, in every language. It
              cannot be put back. You would write a new one.
            </p>
          </Confirm>
        )}
      </div>
    </article>
  );
}

function OneText({
  notice,
  text,
  closed,
  onWrite,
}: {
  notice: Notice;
  text: Text;
  closed: boolean;
  onWrite?: () => void;
}) {
  const site = useSite();
  const approve = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}/approval', {
          params: {
            path: { mosqueId: site.mosqueId, noticeId: notice.id, language: text.language },
          },
          body: { version: text.version },
        }),
      ),
    { refresh: [noticesKey(site.mosqueId)] },
  );
  const waiting = text.status === 'draft' && !closed;
  return (
    <section className="border-t border-line py-3">
      <h3 className="flex items-center gap-2 text-[0.93em] font-semibold">
        <Seal
          state={text.status === 'approved' ? 'full' : 'half'}
          className="size-4 text-gold-ink"
        />
        <span lang={text.language}>{NAMES[text.language]}</span>
        <span className="font-normal text-quiet">
          {text.status === 'approved' ? 'approved' : 'not approved'}
        </span>
      </h3>
      <div lang={text.language} dir={directionOf(text.language)} className="mt-1">
        {text.language !== 'en' && <p className="font-semibold">{text.title}</p>}
        <p className="whitespace-pre-line">{text.body}</p>
      </div>
      {waiting && text.outdated && (
        <p className="mt-2 font-medium text-alert">
          The English text changed after this was translated. Check it and save it again.
        </p>
      )}
      <Refusal error={approve.error} />
      {waiting && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {site.may('content:approve') && !text.mine && !text.outdated && (
            <Submit
              type="button"
              busy={approve.isPending}
              onClick={() => approve.mutate(undefined)}
            >
              Approve {NAMES[text.language]}
            </Submit>
          )}
          {text.mine && (
            <p className="text-quiet">You wrote this, so another person approves it.</p>
          )}
          {onWrite && (
            <button type="button" className="button" onClick={onWrite}>
              Edit {NAMES[text.language]}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function WriteText({
  notice,
  language,
  text,
  onDone,
}: {
  notice: Notice;
  language: Language;
  text: Text | null;
  onDone: () => void;
}) {
  const site = useSite();
  // The version this person started from. Someone else's later edit must not be overwritten.
  const [started] = useState(text?.version ?? 0);
  const save = useWrite(
    (body: Shape<'TranslationInput'>) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}', {
          params: { path: { mosqueId: site.mosqueId, noticeId: notice.id, language } },
          body,
        }),
      ),
    { refresh: [noticesKey(site.mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ title: string; body: string }, Shape<'TranslationInput'>>(
    TranslationInput,
    { title: text?.title ?? '', body: text?.body ?? '' },
    { refused: save.error, shape: (v) => ({ ...v, from: started }) },
  );
  const { errors } = form.formState;
  const written = { lang: language, dir: directionOf(language) };
  return (
    <form
      noValidate
      className="border-t border-line py-4"
      onSubmit={(e) => void form.handleSubmit((b) => save.mutate(b))(e)}
    >
      <h3 className="mb-3 font-semibold">
        <span lang={language}>{NAMES[language]}</span>
      </h3>
      <TextField
        label="Title"
        maxLength={120}
        {...written}
        {...form.register('title')}
        error={errors.title?.message}
      />
      <AreaField
        label="Text"
        rows={5}
        maxLength={2000}
        {...written}
        {...form.register('body')}
        error={errors.body?.message}
      />
      <Refusal error={save.error} />
      <div className="mt-3 flex flex-wrap gap-3">
        <Submit busy={save.isPending}>Save for approval</Submit>
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
