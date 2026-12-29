'use client';
import { useId, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  declarationText,
  LEAST_GIFT_PENCE,
  localClockAt,
  localDateAt,
  penceOf,
} from '@mosque/domain';
import { longDate, ltr } from '@/lib/format';
import { keepReference, money, type Campaign } from '@/lib/giving';
import { api, ask, Refused, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { Box } from './box';
import { Fresh, Trouble } from './member';

interface Place {
  slug: string;
  mosque: string;
  zone: string;
}
type Charity = NonNullable<Shape<'Giving'>['charity']>;
type Donor = Record<'title' | 'firstName' | 'lastName' | 'house' | 'postcode', string>;
const NOBODY: Donor = { title: '', firstName: '', lastName: '', house: '', postcode: '' };
/** In the order of the form. HMRC's schedule takes no more letters than these. */
const DONOR = [
  ['title', 4],
  ['firstName', 35],
  ['lastName', 35],
  ['house', 40],
  ['postcode', 10],
] as const;

export const Give = (props: Place & { charity: Charity; campaigns: Campaign[] }) => (
  <Fresh>
    <GiveForm {...props} />
  </Fresh>
);

function GiveForm({
  slug,
  mosque,
  zone,
  charity,
  campaigns,
}: Place & { charity: Charity; campaigns: Campaign[] }) {
  const t = useTranslations('give');
  const language = useLocale();
  const id = useId();
  const keyFor = useDecisionKey();
  const [chosen, setChosen] = useState(campaigns.length === 1 ? (campaigns[0]?.id ?? '') : '');
  const [amount, setAmount] = useState('');
  const [aid, setAid] = useState(false);
  const [donor, setDonor] = useState(NOBODY);
  const [tried, setTried] = useState(false);
  const campaign = campaigns.find((c) => c.id === chosen);
  const typed = penceOf(amount);
  const least = campaign?.leastPence ?? LEAST_GIFT_PENCE;
  const fits = typed !== null && typed >= least && typed <= (campaign?.mostPence ?? typed);
  const pence = fits ? typed : null;
  const claims = aid && Boolean(campaign?.giftAidTo);
  const send = useWrite(
    (body: Shape<'GiftInput'>) =>
      ask(
        api.POST('/v1/public/mosques/{slug}/gifts', {
          params: { path: { slug }, header: { 'idempotency-key': keyFor(body) } },
          body,
          credentials: 'omit',
        }),
      ),
    { done: ({ reference }) => keepReference(slug, reference) },
  );
  if (send.data && campaign && pence !== null)
    return <ToPayment page={send.data} pence={pence} campaign={campaign} />;

  const { error } = send;
  const wrong = (field: string) =>
    error instanceof Refused && error.issues.some((i) => i.path === `giftAid.${field}`);
  const missing = (field: keyof Donor) => tried && field !== 'title' && !donor[field].trim();
  const donorWrong = claims && DONOR.some(([field]) => wrong(field));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (send.isPending || !campaign || pence === null) return;
    if (claims && DONOR.some(([field]) => field !== 'title' && !donor[field].trim())) return;
    send.mutate({
      campaignId: campaign.id,
      pence,
      language,
      giftAid: claims
        ? {
            ...donor,
            title: donor.title.trim() || null,
            wording: declarationText(pence, charity.name),
          }
        : null,
    });
  };
  return (
    <form autoComplete="off" noValidate onSubmit={submit} className="max-w-2xl">
      {campaigns.length === 1 && campaign ? (
        <div className="mb-6 rounded-md border border-line bg-white p-4 sm:p-5">
          <h2 className="text-xl">
            <bdi>{campaign.title}</bdi>
          </h2>
          <About campaign={campaign} zone={zone} />
        </div>
      ) : (
        <fieldset
          className="mb-6"
          aria-describedby={tried && !campaign ? `${id}-choose` : undefined}
        >
          <legend className="mb-2 font-head text-xl font-semibold">{t('choose')}</legend>
          <div className="grid gap-3">
            {campaigns.map((c) => (
              <div
                key={c.id}
                className="rounded-md border border-line bg-white p-4 has-checked:border-leaf has-checked:bg-paper"
              >
                <label className="flex min-h-11 cursor-pointer items-start gap-3 text-lg font-semibold">
                  <input
                    type="radio"
                    name="campaign"
                    className="mt-1 size-5 shrink-0 accent-leaf"
                    checked={chosen === c.id}
                    onChange={() => setChosen(c.id)}
                  />
                  <bdi>{c.title}</bdi>
                </label>
                <div className="ps-8">
                  <About campaign={c} zone={zone} />
                </div>
              </div>
            ))}
          </div>
          {tried && !campaign && (
            <p id={`${id}-choose`} role="alert" className="mt-2 font-medium text-alert">
              {t('chooseWrong')}
            </p>
          )}
        </fieldset>
      )}
      <Box
        id={`${id}-amount`}
        label={t('amount')}
        help={campaign && t('limits', limits(campaign))}
        error={tried && pence === null && t('amountWrong')}
      >
        {(described) => (
          <span dir="ltr" className="flex max-w-xs items-center gap-2">
            <span aria-hidden="true" className="text-2xl font-semibold">
              £
            </span>
            <input
              {...described}
              inputMode="decimal"
              autoComplete="off"
              maxLength={12}
              className="field clock text-2xl"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </span>
        )}
      </Box>
      {campaign?.giftAidTo && (
        <section className="mb-6 rounded-md border border-line bg-paper p-4 sm:p-5">
          <h2 className="text-xl">Gift Aid</h2>
          <p className="my-2">{t('aidHelp', { name: campaign.giftAidTo })}</p>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 font-semibold">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-leaf"
              checked={aid}
              onChange={(e) => setAid(e.target.checked)}
            />
            {t('aidYes')}
          </label>
          {aid && (
            <div className="mt-4">
              <p className="mb-4 text-[0.93em]">{t('aidWho')}</p>
              {DONOR.map(([field, most]) => (
                <Box
                  key={field}
                  id={`${id}-${field}`}
                  label={t(`donor.${field}`)}
                  error={
                    (missing(field) || wrong(field)) &&
                    t(field === 'postcode' ? 'postcodeWrong' : 'donorWrong')
                  }
                >
                  {(described) => (
                    <input
                      {...described}
                      autoComplete="off"
                      maxLength={most}
                      className={`field ${most > 10 ? 'max-w-sm' : 'max-w-40'}`}
                      value={donor[field]}
                      onChange={(e) => setDonor({ ...donor, [field]: e.target.value })}
                    />
                  )}
                </Box>
              ))}
              {language !== 'en' && (
                <p className="mb-2 text-[0.93em] text-quiet">{t('aidEnglish')}</p>
              )}
              <Declaration pence={pence} charity={charity.name} wait={t('aidAmount')} />
            </div>
          )}
        </section>
      )}
      {campaign && pence !== null && (
        <section className="mb-5 border-s-4 border-gold bg-paper px-4 py-3">
          <h2 className="text-lg">{t('check')}</h2>
          <p className="font-semibold">
            {t('sum', { amount: money(pence), name: campaign.title })}
          </p>
          <p>{t('to', { name: charity.name, place: mosque })}</p>
          {claims && <p>{t('withAid')}</p>}
        </section>
      )}
      {!donorWrong && <Trouble error={error} />}
      <button
        type="submit"
        aria-disabled={send.isPending}
        className={`button button-main ${send.isPending ? 'opacity-70' : ''}`}
      >
        {send.isPending ? t('opening') : t('next')}
      </button>
    </form>
  );
}

const limits = (c: Campaign) => ({ least: money(c.leastPence), most: money(c.mostPence) });

/** Who may spend it on what. The mosque wrote these words, and two people checked them. */
function About({ campaign: c, zone }: { campaign: Campaign; zone: string }) {
  const t = useTranslations();
  const ends = Date.parse(c.closesAt);
  return (
    <>
      <p className="my-2 whitespace-pre-line">
        <bdi>{c.about}</bdi>
      </p>
      <dl className="grid gap-1 text-[0.96em]">
        <Fact name={t('give.fund')}>
          <bdi>{c.fund.name}</bdi> ({t(`give.kind.${c.fund.kind}`)})
        </Fact>
        <Fact name={t('give.rules')}>
          <bdi>{c.fund.rules}</bdi>
        </Fact>
        {c.fund.decidedBy && (
          <Fact name={t('give.decidedBy')}>
            <bdi>{c.fund.decidedBy}</bdi>
          </Fact>
        )}
        <Fact name={t('give.fees')}>
          {c.feesFrom ? t('give.feesOther', { name: c.feesFrom }) : t('give.feesOwn')}
        </Fact>
        <Fact name={t('give.until')}>
          {t('give.untilAt', {
            time: ltr(localClockAt(ends, zone)),
            date: longDate(t, localDateAt(ends, zone)),
          })}
        </Fact>
      </dl>
    </>
  );
}
const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt className="inline font-semibold">{name}: </dt>
    <dd className="inline">{children}</dd>
  </div>
);

/**
 * HMRC's words, in English only: a translation would be ours, not theirs. The line about 25p, and
 * the notes, stand next to the declaration on HMRC's own form:
 * https://www.gov.uk/government/publications/charities-gift-aid-declaration-form-for-a-single-donation
 */
function Declaration({
  pence,
  charity,
  wait,
}: {
  pence: number | null;
  charity: string;
  wait: string;
}) {
  return (
    <>
      {pence === null ? (
        <p className="font-semibold">{wait}</p>
      ) : (
        <p lang="en" dir="ltr" className="border-s-4 border-leaf bg-white px-4 py-3">
          {declarationText(pence, charity)}
        </p>
      )}
      <details className="mt-3">
        <summary lang="en" className="min-h-11 cursor-pointer py-2 underline underline-offset-4">
          Notes from HM Revenue and Customs
        </summary>
        <div lang="en" dir="ltr" className="grid gap-2 text-[0.96em]">
          <p>
            Gift Aid is reclaimed by the charity from the tax you pay for the current tax year. Your
            address is needed to identify you as a current UK taxpayer.
          </p>
          <p>Please notify the charity if you:</p>
          <ul className="list-disc ps-5">
            <li>want to cancel this declaration</li>
            <li>change your name or home address</li>
            <li>no longer pay sufficient tax on your income and/or capital gains</li>
          </ul>
          <p>
            If you pay Income Tax at the higher or additional rate and want to receive the
            additional tax relief due to you, you must include all your Gift Aid donations on your
            Self-Assessment tax return or ask HM Revenue and Customs to adjust your tax code.
          </p>
        </div>
      </details>
    </>
  );
}

/** The reference comes first, because the next page belongs to somebody else. */
function ToPayment({
  page,
  pence,
  campaign,
}: {
  page: Shape<'GiftPage'>;
  pence: number;
  campaign: Campaign;
}) {
  const t = useTranslations('give');
  return (
    <div className="max-w-2xl rounded-md border border-line bg-paper p-4 sm:p-5">
      <h2 ref={(heading) => heading?.focus()} tabIndex={-1} className="text-xl outline-none">
        {t('keep')}
      </h2>
      <p dir="ltr" className="clock my-2 text-3xl font-semibold tracking-wider">
        {page.reference}
      </p>
      <p>{t('keepHelp')}</p>
      <p className="mt-4 font-semibold">
        {t('sum', { amount: money(pence), name: campaign.title })}
      </p>
      <p className="mb-4">{t('payHelp')}</p>
      <a className="button button-main" href={page.url} rel="noreferrer">
        {t('pay')}
      </a>
    </div>
  );
}
