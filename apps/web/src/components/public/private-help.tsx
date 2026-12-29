'use client';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CARE_VOICES, localClockAt, localDateAt, SHORTEST_WINDOW_MINUTES } from '@mosque/domain';
import { NAMES, type Language } from '@/i18n/names';
import { longDate, ltr } from '@/lib/format';
import { api, ask, Refused, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { Ask, Fresh, Trouble } from './member';
import { PhoneLink } from './phone';

/**
 * Nothing here is kept on the device: no browser store, no address, and no suggestions from what was
 * typed before. Somebody else may hold it next.
 */
type Service = Shape<'HelpService'>;
type Status = Shape<'HelpStatus'>;
type Receipt = Shape<'HelpReceipt'>;
interface Place {
  slug: string;
  zone: string;
}

const HALF_HOUR = 30;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clock = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** Every half hour while somebody is there, and the end itself. */
function steps(opens: string, closes: string): string[] {
  const end = minutes(closes);
  const found: string[] = [];
  for (let at = minutes(opens); at < end; at += HALF_HOUR) found.push(clock(at));
  return [...found, closes];
}

const focus = (heading: HTMLElement | null) => heading?.focus();
const wrongPart = (error: unknown, path: string) =>
  error instanceof Refused && error.issues.some((i) => i.path.startsWith(path));

export const AskForCall = (props: Place & { service: Service }) => (
  <Fresh>
    <AskForm {...props} />
  </Fresh>
);

function AskForm({ slug, zone, service }: Place & { service: Service }) {
  const t = useTranslations();
  const id = useId();
  const keyFor = useDecisionKey();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState<Language>(useLocale());
  const [voice, setVoice] = useState<Shape<'CareVoice'>>('either');
  const [days, setDays] = useState<number[]>([]);
  const [from, setFrom] = useState(service.opens);
  const [until, setUntil] = useState(service.closes);
  const [noDay, setNoDay] = useState(false);
  const longEnough = (a: string, b: string) => minutes(b) - minutes(a) >= SHORTEST_WINDOW_MINUTES;
  const all = steps(service.opens, service.closes);
  const send = useWrite(() => {
    const safe = { days, from, to: until };
    const body = { name: name.trim(), phone: phone.trim(), language, voice, safe };
    return ask(
      api.POST('/v1/public/mosques/{slug}/help', {
        params: { path: { slug }, header: { 'idempotency-key': keyFor(body) } },
        body,
        credentials: 'omit',
      }),
    );
  });
  if (send.data) return <Sent receipt={send.data} phone={phone.trim()} zone={zone} />;
  const badName = wrongPart(send.error, 'name');
  const badPhone = wrongPart(send.error, 'phone');
  const tooMany = send.error instanceof Refused && send.error.status === 429;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNoDay(!days.length);
    if (!send.isPending && days.length) send.mutate(undefined);
  };
  return (
    <form autoComplete="off" onSubmit={submit} className="max-w-xl">
      <p className="mb-5">{t('help.askHelp')}</p>
      <Box
        id={`${id}-name`}
        label={t('help.name')}
        help={t('help.nameHelp')}
        error={badName && t('help.nameWrong')}
      >
        {(described) => (
          <input
            {...described}
            required
            maxLength={40}
            autoComplete="off"
            className="field max-w-xs"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Box>
      <Box
        id={`${id}-phone`}
        label={t('help.phone')}
        help={t('help.phoneHelp')}
        error={badPhone && t('appointments.phoneWrong')}
      >
        {(described) => (
          <input
            {...described}
            type="tel"
            required
            dir="ltr"
            maxLength={20}
            autoComplete="off"
            className="field max-w-xs"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        )}
      </Box>
      <fieldset className="mb-5" aria-describedby={`${id}-safe${noDay ? ` ${id}-no-day` : ''}`}>
        <legend className="font-semibold">{t('help.days')}</legend>
        <p id={`${id}-safe`} className="mb-2 text-[0.93em] text-quiet">
          {t('help.daysHelp')}
        </p>
        <div className="flex flex-wrap gap-2">
          {service.weekdays.map((day) => (
            <Choice
              key={day}
              type="checkbox"
              checked={days.includes(day)}
              onChange={() => {
                setNoDay(false);
                setDays(days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort());
              }}
            >
              {t(`date.days.${day}` as 'date.days.1')}
            </Choice>
          ))}
        </div>
        {noDay && (
          <p id={`${id}-no-day`} role="alert" className="mt-1 font-medium text-alert">
            {t('help.noDay')}
          </p>
        )}
      </fieldset>
      <div className="mb-5 flex flex-wrap gap-x-6">
        <Box id={`${id}-from`} label={t('help.from')}>
          {(described) => (
            <select
              {...described}
              autoComplete="off"
              className="field clock w-32"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                if (!longEnough(e.target.value, until)) setUntil(service.closes);
              }}
            >
              {all
                .filter((c) => longEnough(c, service.closes))
                .map((c) => (
                  <option key={c}>{c}</option>
                ))}
            </select>
          )}
        </Box>
        <Box id={`${id}-until`} label={t('help.until')}>
          {(described) => (
            <select
              {...described}
              autoComplete="off"
              className="field clock w-32"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            >
              {all
                .filter((c) => longEnough(from, c))
                .map((c) => (
                  <option key={c}>{c}</option>
                ))}
            </select>
          )}
        </Box>
      </div>
      <fieldset className="mb-5">
        <legend className="mb-2 font-semibold">{t('help.voice')}</legend>
        <div className="flex flex-wrap gap-2">
          {CARE_VOICES.map((v) => (
            <Choice
              key={v}
              type="radio"
              name="voice"
              checked={voice === v}
              onChange={() => setVoice(v)}
            >
              {t(`help.voices.${v}`)}
            </Choice>
          ))}
        </div>
      </fieldset>
      <Box id={`${id}-language`} label={t('help.language')}>
        {(described) => (
          <select
            {...described}
            autoComplete="off"
            className="field max-w-xs"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {Object.entries(NAMES).map(([code, own]) => (
              <option key={code} value={code} lang={code}>
                {own}
              </option>
            ))}
          </select>
        )}
      </Box>
      {tooMany ? (
        <div role="alert" className="my-3 border-s-4 border-alert bg-alert-paper px-4 py-3">
          <p>{t('help.tooMany')}</p>
          <PhoneLink number={service.phone} />
        </div>
      ) : (
        !badName && !badPhone && <Trouble error={send.error} />
      )}
      <button
        type="submit"
        aria-disabled={send.isPending}
        className={`button button-main ${send.isPending ? 'opacity-70' : ''}`}
      >
        {send.isPending ? t('account.loading') : t('help.send')}
      </button>
    </form>
  );
}

/** A label, what it means and what was wrong, tied to one field. */
function Box({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  error?: string | false;
  children: (described: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': true | undefined;
  }) => ReactNode;
}) {
  return (
    <div className="mb-5">
      <label htmlFor={id} className="mb-1 block font-semibold">
        {label}
      </label>
      {help && (
        <p id={`${id}-help`} className="mb-1 text-[0.93em] text-quiet">
          {help}
        </p>
      )}
      {children({
        id,
        'aria-describedby':
          [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 font-medium text-alert">
          {error}
        </p>
      )}
    </div>
  );
}

const Choice = ({
  children,
  ...input
}: {
  type: 'checkbox' | 'radio';
  name?: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line bg-white px-3 has-checked:border-leaf has-checked:bg-paper has-checked:font-semibold">
    <input {...input} className="size-5 shrink-0 accent-leaf" />
    {children}
  </label>
);

function Sent({ receipt, phone, zone }: { receipt: Receipt; phone: string; zone: string }) {
  const t = useTranslations();
  const [noted, setNoted] = useState(false);
  return (
    <div className="max-w-xl rounded-md border border-line bg-paper p-4 sm:p-5">
      <h3 key={String(noted)} ref={focus} tabIndex={-1} className="text-lg outline-none">
        {t('help.sent')}
      </h3>
      <p>{t('help.callBy', moment(t, receipt.callBy, zone))}</p>
      {!noted && (
        <>
          <p className="mt-3 font-semibold">{t('help.reference')}</p>
          <p dir="ltr" className="clock my-1 text-3xl font-semibold tracking-wider">
            {receipt.reference}
          </p>
          <p>{t('help.referenceHelp')}</p>
          <p className="mt-3">{t('help.willCall', { number: ltr(phone) })}</p>
          <button type="button" className="button mt-4" onClick={() => setNoted(true)}>
            {t('help.noted')}
          </button>
        </>
      )}
    </div>
  );
}

const moment = (t: ReturnType<typeof useTranslations<never>>, instant: string, zone: string) => {
  const at = Date.parse(instant);
  return { time: ltr(localClockAt(at, zone)), date: longDate(t, localDateAt(at, zone)) };
};

export const FollowRequest = (props: Place & { phone: string }) => (
  <Fresh>
    <Follow {...props} />
  </Fresh>
);

function Follow({ slug, zone, phone }: Place & { phone: string }) {
  const t = useTranslations();
  const id = useId();
  const [reference, setReference] = useState('');
  const look = useWrite(() =>
    ask(
      api.POST('/v1/public/mosques/{slug}/help/status', {
        params: { path: { slug } },
        body: { reference },
        credentials: 'omit',
      }),
    ),
  );
  if (look.data)
    return (
      <Progress
        first={look.data}
        reference={reference}
        slug={slug}
        zone={zone}
        phone={phone}
        close={() => {
          setReference('');
          look.reset();
        }}
      />
    );
  const { error } = look;
  const wrong = wrongPart(error, 'reference');
  const unknown = error instanceof Refused && error.status === 404;
  return (
    <form
      autoComplete="off"
      className="max-w-xl"
      onSubmit={(event) => {
        event.preventDefault();
        if (!look.isPending) look.mutate(undefined);
      }}
    >
      <Box
        id={`${id}-reference`}
        label={t('help.reference')}
        help={t('help.followHelp')}
        error={(wrong && t('help.referenceWrong')) || (unknown && t('help.unknown'))}
      >
        {(described) => (
          <input
            {...described}
            required
            dir="ltr"
            maxLength={20}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="field clock max-w-xs text-xl tracking-wider"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        )}
      </Box>
      {!wrong && !unknown && <Trouble error={error} />}
      <button type="submit" aria-disabled={look.isPending} className="button">
        {look.isPending ? t('account.loading') : t('help.look')}
      </button>
    </form>
  );
}

function Progress({
  first,
  reference,
  slug,
  zone,
  phone,
  close,
}: Place & { first: Status; reference: string; phone: string; close: () => void }) {
  const t = useTranslations();
  const [status, setStatus] = useState(first);
  const asking = { params: { path: { slug } }, body: { reference }, credentials: 'omit' } as const;
  const withdraw = useWrite(
    () => ask(api.POST('/v1/public/mosques/{slug}/help/withdrawal', asking)),
    { done: setStatus },
  );
  const review = useWrite(() => ask(api.POST('/v1/public/mosques/{slug}/help/review', asking)), {
    done: setStatus,
  });
  const { stage, late, lastCallAt, spokeAt, told, callBy, reviewUntil, canWithdraw } = status;
  const open = stage === 'waiting' || stage === 'working';
  return (
    <div className="max-w-xl rounded-md border border-line bg-paper p-4 sm:p-5">
      <h3 key={stage} ref={focus} tabIndex={-1} className="text-lg outline-none">
        {t(`help.stage.${stage}`)}
      </h3>
      {late && (
        <div className="my-3 border-s-4 border-alert bg-alert-paper px-4 py-3">
          <p>{t('help.late')}</p>
          <PhoneLink number={phone} />
        </div>
      )}
      {open && lastCallAt && <p>{t('help.lastCall', moment(t, lastCallAt, zone))}</p>}
      {open && !late && !spokeAt && <p>{t('help.callBy', moment(t, callBy, zone))}</p>}
      {stage === 'closed' && told === false && (
        <div className="my-3 border-s-4 border-gold bg-white px-4 py-3">
          <p>{t('help.untold')}</p>
          <PhoneLink number={phone} />
        </div>
      )}
      {stage === 'closed' && (
        <p>
          {reviewUntil
            ? t('help.reviewHelp', { date: moment(t, reviewUntil, zone).date })
            : t('help.reviewEnded')}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        {reviewUntil && (
          <button
            type="button"
            className="button button-main"
            aria-disabled={review.isPending}
            onClick={() => {
              if (!review.isPending) review.mutate(undefined);
            }}
          >
            {review.isPending ? t('account.loading') : t('help.review')}
          </button>
        )}
        {canWithdraw && (
          <Ask
            open={t('help.withdraw')}
            title={t('help.withdrawTitle')}
            act={t('help.withdrawYes')}
            back={t('help.keep')}
            busy={withdraw.isPending}
            run={() => withdraw.mutateAsync(undefined)}
          >
            <p>{t('help.withdrawHelp')}</p>
          </Ask>
        )}
        <button type="button" className="button" onClick={close}>
          {t('help.hide')}
        </button>
      </div>
      <Trouble error={review.error} />
    </div>
  );
}
