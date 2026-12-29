'use client';
import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { longDate, ltr } from '@/lib/format';
import { keepReference, keptReference, money, nextLook } from '@/lib/giving';
import { api, ask, Refused, type Shape } from '@/lib/staff-api';
import { Box } from './box';
import { Fresh, Loading, Trouble } from './member';

type Gift = Shape<'Gift'>;
interface Place {
  slug: string;
  mosque: string;
  zone: string;
}

export const FindGift = (props: Place) => (
  <Fresh>
    <Find {...props} />
  </Fresh>
);

/** Coming back from the payment page proves nothing, so this asks our own record. */
function Find({ slug, mosque, zone }: Place) {
  const t = useTranslations('give');
  const id = useId();
  // Undefined until the page has looked at what this tab keeps.
  const [reference, setReference] = useState<string | null>();
  const [typed, setTyped] = useState('');
  useEffect(() => setReference(keptReference(slug)), [slug]);
  const gift = useQuery({
    queryKey: ['gift', slug, reference],
    enabled: Boolean(reference),
    gcTime: 0,
    retry: false,
    queryFn: () =>
      ask(
        api.POST('/v1/public/mosques/{slug}/gifts/status', {
          params: { path: { slug } },
          body: { reference: reference ?? '' },
          credentials: 'omit',
        }),
      ),
    refetchInterval: ({ state }) =>
      state.data?.state === 'started' ? nextLook(state.dataUpdateCount) : false,
  });
  if (reference === undefined) return <Loading />;
  const hide = () => {
    keepReference(slug, null);
    setTyped('');
    setReference(null);
  };
  if (reference && gift.data)
    return (
      <OneGift gift={gift.data} mosque={mosque} zone={zone} reference={reference} hide={hide} />
    );
  const { error } = gift;
  const wrong = error instanceof Refused && error.issues.length > 0;
  const unknown = error instanceof Refused && error.status === 404;
  return (
    <form
      autoComplete="off"
      noValidate
      className="max-w-xl"
      onSubmit={(event) => {
        event.preventDefault();
        if (gift.isFetching) return;
        if (typed.trim() === reference) void gift.refetch();
        else setReference(typed.trim() || null);
      }}
    >
      <Box
        id={`${id}-reference`}
        label={t('reference')}
        help={t('referenceHelp')}
        error={(wrong && t('referenceWrong')) || (unknown && t('unknown'))}
      >
        {(described) => (
          <input
            {...described}
            dir="ltr"
            maxLength={20}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="field clock max-w-xs text-xl tracking-wider"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
      </Box>
      {!wrong && !unknown && <Trouble error={error} />}
      <button type="submit" aria-disabled={gift.isFetching} className="button button-main">
        {gift.isFetching ? t('looking') : t('look')}
      </button>
    </form>
  );
}

function OneGift({
  gift: g,
  mosque,
  zone,
  reference,
  hide,
}: {
  gift: Gift;
  mosque: string;
  zone: string;
  reference: string;
  hide: () => void;
}) {
  const t = useTranslations();
  const day = (instant: string) => {
    const at = Date.parse(instant);
    return t('give.dayAt', {
      time: ltr(localClockAt(at, zone)),
      date: longDate(t, localDateAt(at, zone)),
    });
  };
  return (
    <section className="max-w-2xl rounded-md border border-line bg-paper p-4 sm:p-5">
      <div aria-live="polite">
        <h2 className="text-xl">{t(`give.state.${g.state}`)}</h2>
        <p className="no-print mt-1">{t(`give.stateHelp.${g.state}`)}</p>
        {g.returnedPence > 0 && (
          <p className="mt-2 font-semibold">
            {t('give.returned', { amount: money(g.returnedPence) })}
          </p>
        )}
      </div>
      {g.test && <p className="mt-3 font-semibold text-alert">{t('give.test')}</p>}
      <dl className="my-4 divide-y divide-line border-y border-line">
        <Row name={t('give.amount')}>{money(g.pence)}</Row>
        {g.receiptNo !== null && (
          <Row name={t('give.receipt')}>
            <span className="clock">{g.receiptNo}</span>
          </Row>
        )}
        <Row name={t(g.paidAt ? 'give.paidAt' : 'give.startedAt')}>
          {day(g.paidAt ?? g.startedAt)}
        </Row>
        <Row name={t('give.for')}>
          <bdi>{g.campaign}</bdi>
        </Row>
        <Row name={t('give.fund')}>
          <bdi>{g.fund}</bdi>
        </Row>
        <Row name={t('give.receiver')}>
          <bdi>{g.charity.name}</bdi>
          <br />
          {t(`give.register.${g.charity.register}`, { number: ltr(g.charity.registerNumber) })}
        </Row>
        <Row name={t('give.mosque')}>
          <bdi>{mosque}</bdi>
        </Row>
        <Row name={t('give.reference')}>
          <span className="clock tracking-wider">{reference.toUpperCase()}</span>
        </Row>
      </dl>
      {g.giftAid && (
        <div className="mb-4">
          <h3 className="text-lg">Gift Aid</h3>
          <p lang="en" dir="ltr" className="my-1 text-[0.96em]">
            {g.giftAid.wording}
          </p>
          <p>
            {g.giftAid.withdrawnAt
              ? t('give.aidWithdrawn', { date: day(g.giftAid.withdrawnAt) })
              : t('give.aidGiven', { date: day(g.giftAid.givenAt) })}
          </p>
        </div>
      )}
      <div className="no-print flex flex-wrap gap-3">
        {g.state === 'paid' && (
          <button type="button" className="button button-main" onClick={() => print()}>
            {t('give.print')}
          </button>
        )}
        <button type="button" className="button" onClick={hide}>
          {t('give.hide')}
        </button>
      </div>
    </section>
  );
}
const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="flex flex-wrap justify-between gap-x-6 py-2">
    <dt className="text-quiet">{name}</dt>
    <dd className="font-semibold">{children}</dd>
  </div>
);
