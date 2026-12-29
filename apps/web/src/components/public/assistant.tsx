'use client';
import { useId, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { longDate, ltr, slotName } from '@/lib/format';
import { api, ask, Refused, useWrite, type Shape } from '@/lib/staff-api';
import { Danger } from './danger';
import { Fresh, Trouble } from './member';
import { PhoneLink } from './phone';

type Answer = Shape<'AssistantAnswer'>;
type Fact = Answer['facts'][number];
interface Place {
  slug: string;
  zone: string;
  phone: string;
}
const EXAMPLES = ['next_prayer', 'friday', 'events', 'food', 'giving', 'visit', 'contact'] as const;

export const Assistant = (props: Place) => (
  <Fresh>
    <AssistantForm {...props} />
  </Fresh>
);

/**
 * Questions in, published facts out. The page writes every answer itself from the facts, unless
 * the service sent wording that it checked against them. Nothing typed is kept on this device.
 */
function AssistantForm({ slug, zone, phone }: Place) {
  const t = useTranslations('assistant');
  const language = useLocale();
  const id = useId();
  const [question, setQuestion] = useState('');
  const send = useWrite((q: string) =>
    ask(
      api.POST('/v1/public/mosques/{slug}/assistant', {
        params: { path: { slug } },
        body: { question: q, language },
        credentials: 'omit',
      }),
    ),
  );
  const submit = (q: string) => {
    if (q.trim()) send.mutate(q.trim());
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(question);
  };
  const off = send.error instanceof Refused && send.error.status === 404;
  return (
    <div className="grid gap-6">
      <form onSubmit={onSubmit} className="grid gap-2" autoComplete="off">
        <label htmlFor={`${id}q`} className="font-semibold">
          {t('label')}
        </label>
        <p id={`${id}h`} className="text-quiet">
          {t('hint')}
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            id={`${id}q`}
            aria-describedby={`${id}h ${id}k`}
            className="field max-w-xl flex-1"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            autoComplete="off"
            spellCheck
          />
          <button type="submit" className="button button-main" disabled={send.isPending}>
            {t('send')}
          </button>
        </div>
        <p id={`${id}k`} className="text-[0.9em] text-quiet">
          {t('kept')}
        </p>
      </form>

      <div aria-live="polite">
        {send.isPending && <p>{t('asking')}</p>}
        {off ? <p>{t('off')}</p> : <Trouble error={send.isPending ? null : send.error} />}
        {send.data && !send.isPending && <Reply answer={send.data} slug={slug} zone={zone} />}
      </div>

      <section>
        <h2 className="mb-2 text-xl">{t('try')}</h2>
        <ul className="flex flex-wrap gap-2">
          {EXAMPLES.map((topic) => (
            <li key={topic}>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setQuestion(t(`examples.${topic}`));
                  submit(t(`examples.${topic}`));
                }}
              >
                {t(`topics.${topic}`)}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-quiet">
        {t('callMosque')}
        <PhoneLink number={phone} />
      </p>
    </div>
  );
}

function Reply({ answer, slug, zone }: { answer: Answer; slug: string; zone: string }) {
  const t = useTranslations('assistant');
  const checked = ltr(localClockAt(Date.parse(answer.checkedAt), zone));
  const more = answer.page && (
    <a
      className="button mt-3"
      href={answer.page === 'today' ? `/m/${slug}` : `/m/${slug}/${answer.page}`}
    >
      {t('more')}
    </a>
  );
  const call = (
    <p className="mt-2">
      {t('callMosque')}
      <PhoneLink number={answer.phone} />
    </p>
  );
  let body;
  if (answer.outcome === 'handed_over' && answer.topic === 'urgent')
    body = (
      <>
        <p className="mb-3 font-semibold">{t('urgent')}</p>
        <Danger />
        {more}
      </>
    );
  else if (answer.outcome === 'handed_over')
    body = (
      <>
        <p>{t('ruling')}</p>
        {call}
      </>
    );
  else if (answer.outcome === 'not_understood') body = <p>{t('unknown')}</p>;
  else if (answer.outcome === 'nothing_published')
    body = (
      <>
        <p>{t('nothing')}</p>
        {call}
        {more}
      </>
    );
  else
    body = (
      <>
        {answer.wording && <p className="mb-2 text-lg">{answer.wording}</p>}
        {answer.facts.length > 0 && (
          <>
            {answer.wording && <h3 className="text-base text-quiet">{t('published')}</h3>}
            <ul className="grid gap-2">
              {answer.facts.map((fact, i) => (
                <li key={i}>
                  <FactLine fact={fact} slug={slug} zone={zone} />
                </li>
              ))}
            </ul>
          </>
        )}
        {answer.topic === 'food' && <p className="mt-2">{t('noNames')}</p>}
        {more}
      </>
    );
  return (
    <section className="rounded-lg border border-line bg-paper px-4 py-3">
      <h2 className="sr-only">{t('answer')}</h2>
      {body}
      <p className="mt-3 text-[0.85em] text-quiet">
        {t('checked', { time: checked })} · {t('notAdvice')}
      </p>
    </section>
  );
}

function FactLine({ fact, slug, zone }: { fact: Fact; slug: string; zone: string }) {
  const t = useTranslations();
  const a = (key: string, values?: Record<string, string>) =>
    t(`assistant.${key}` as 'assistant.title', values as never);
  const clock = (instant: string) => ltr(localClockAt(Date.parse(instant), zone));
  switch (fact.kind) {
    case 'congregation': {
      const { next, reason } = fact.congregation;
      if (!next?.congregation) {
        const why = reason === 'nothing_scheduled' ? 'nothing' : 'tomorrowNotApproved';
        return <p>{t(`next.${why}`)}</p>;
      }
      const today = localDateAt(Date.now(), zone);
      return (
        <p className="text-lg font-semibold">
          {a(next.date === today ? 'next' : 'nextTomorrow', {
            prayer: slotName(t, next),
            time: ltr(next.congregation.local),
          })}
        </p>
      );
    }
    case 'friday':
      return (
        <div>
          <p className="font-semibold">{a('friday', { date: longDate(t, fact.date) })}</p>
          <ul>
            {fact.slots.map((s) => (
              <li key={s.seq}>
                {slotName(t, s)}:{' '}
                {a('khutbah', { time: s.khutbah ? ltr(s.khutbah.local) : a('notConfirmed') })} ·{' '}
                {a('congregation', {
                  time: s.congregation ? ltr(s.congregation.local) : a('notConfirmed'),
                })}
              </li>
            ))}
          </ul>
        </div>
      );
    case 'occasion':
      return (
        <p>
          {longDate(t, fact.date)}
          {fact.occasion && <>: {t(`occasion.${fact.occasion}`)}</>}
          {fact.hijriLabel && (
            <>
              {' · '}
              <bdi>{fact.hijriLabel}</bdi>
            </>
          )}
        </p>
      );
    case 'event':
      return (
        <p>
          {fact.eventKind === 'food' && (
            <span className="me-2 rounded-sm bg-gold px-1.5 text-ink">{a('food')}</span>
          )}
          <a href={`/m/${slug}/events/${fact.dateId}`}>
            {a('event', {
              name: fact.title,
              date: `${longDate(t, fact.date)} ${clock(fact.startsAt)}–${clock(fact.endsAt)}`,
              place: fact.venue,
            })}
          </a>
        </p>
      );
    case 'notice':
      return (
        <p>
          {fact.urgent && <strong className="me-2 text-alert">{a('urgentNotice')}</strong>}
          <bdi>{fact.title}</bdi>
        </p>
      );
    case 'campaign':
      return (
        <p>
          {a('campaign', {
            name: fact.title,
            date: longDate(t, localDateAt(Date.parse(fact.closesAt), zone)),
          })}
        </p>
      );
    case 'place': {
      const yes = (v: string) => a(v === 'yes' ? 'yes' : v === 'no' ? 'no' : 'unknownFact');
      return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="font-semibold">{a('address')}</dt>
          <dd>
            <bdi>{fact.address}</bdi>
          </dd>
          <dt className="font-semibold">{a('phone')}</dt>
          <dd>
            <PhoneLink number={fact.phone} />
          </dd>
          <dt className="font-semibold">{a('womensSpace')}</dt>
          <dd>{yes(fact.facilities.womensSpace)}</dd>
          <dt className="font-semibold">{a('stepFree')}</dt>
          <dd>{yes(fact.facilities.stepFreeAccess)}</dd>
        </dl>
      );
    }
  }
}
