'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CampaignInput, CharityInput, FundInput } from '@mosque/contracts';
import { FUND_KINDS, LEAST_GIFT_PENCE, MOST_GIFT_PENCE, pounds, REGISTERS } from '@mosque/domain';
import { WhenFields } from '@/components/staff/clock-field';
import {
  AreaField,
  Buttons,
  ChoiceField,
  Confirm,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { Money, Standing } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { timeInput } from '@/lib/day-form';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import {
  AMOUNT_WRONG,
  amountOf,
  campaignsQuery,
  charitiesQuery,
  fundsQuery,
  KIND,
  moneyKey,
  REGISTER,
  STATE,
  typedAmount,
  useOpenFunds,
  type Fund,
} from '@/lib/staff-money';
import { momentText } from '@/lib/staff-time';

const orNone = (text: string) => text.trim() || null;

export default function Giving() {
  return (
    <>
      <PageHead title="Giving">
        Who receives the money, what it may be spent on, and what people can give to. The treasurer
        prepares each part, and somebody else checks it.
      </PageHead>
      <Charities />
      <Funds />
      <Campaigns />
    </>
  );
}

const Facts = ({ facts }: { facts: readonly (readonly [string, React.ReactNode])[] }) => (
  <dl className="mt-1 grid gap-0.5">
    {facts.map(([name, value]) => (
      <div key={name}>
        <dt className="inline text-quiet">{name}: </dt>
        <dd className="inline">{value}</dd>
      </div>
    ))}
  </dl>
);

function Charities() {
  const { mosqueId, may } = useSite();
  const query = useInfiniteQuery(charitiesQuery(mosqueId));
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="The charity">
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          return (
            <>
              {!all.length && (
                <Empty>No charity is entered yet. Nobody can give before that.</Empty>
              )}
              <ul className="divide-y divide-line">
                {all.map((c) => (
                  <li key={c.id} className="py-4 first:pt-0">
                    <h3 className="text-lg">
                      {c.legalName}
                      {c.endedAt && (
                        <span className="text-quiet"> · Until {momentText(c.endedAt)}</span>
                      )}
                    </h3>
                    <Facts
                      facts={[
                        ['Register', `${REGISTER[c.register]}, ${c.registerNumber}`],
                        ['HMRC reference', c.hmrcRef ?? 'None, so no Gift Aid is claimed'],
                        [
                          'Payment account',
                          <span key="account" className="break-all">
                            {c.providerAccount}
                            {c.test && ' (test mode)'}
                            {!c.connected && !c.endedAt && (
                              <strong className="text-alert">
                                {' '}
                                (the server has no key for it)
                              </strong>
                            )}
                          </span>,
                        ],
                        ['Bank account ends in', c.bankEnding],
                        ['The trustees’ decision', c.authority],
                      ]}
                    />
                    <Standing what="charity" item={c} name={c.legalName}>
                      <p>
                        Money can go to this account after your approval. If another account is in
                        use, it ends at once, and so do the payment pages that are open.
                      </p>
                      <p>
                        First compare the name and number with the register, the accounts with the
                        payment company and the bank, and the decision with the trustees’ minutes.
                      </p>
                    </Standing>
                  </li>
                ))}
              </ul>
              <More query={query} />
              {adding ? (
                <CharityForm before={all[0]} onDone={() => setAdding(false)} />
              ) : (
                may('finance:prepare') && (
                  <button
                    type="button"
                    className="button button-main mt-4"
                    onClick={() => setAdding(true)}
                  >
                    {all.length ? 'Change an account' : 'Enter the charity'}
                  </button>
                )
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

type CharityTyped = Record<
  | 'legalName'
  | 'register'
  | 'registerNumber'
  | 'hmrcRef'
  | 'providerAccount'
  | 'bankEnding'
  | 'authority',
  string
>;
function CharityForm({
  before,
  onDone,
}: {
  before: Shape<'Charity'> | undefined;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'CharityInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/charities', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<CharityTyped, Shape<'CharityInput'>>(
    CharityInput,
    {
      legalName: before?.legalName ?? '',
      register: before?.register ?? '',
      registerNumber: before?.registerNumber ?? '',
      hmrcRef: before?.hmrcRef ?? '',
      providerAccount: before?.providerAccount ?? '',
      bankEnding: before?.bankEnding ?? '',
      authority: '',
    },
    {
      refused: send.error,
      shape: ({ hmrcRef, ...v }) => ({ ...v, hmrcRef: orNone(hmrcRef) }),
    },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <TextField
        label="Legal name of the charity"
        hint="As in the register. It is on every payment page, receipt and Gift Aid declaration."
        maxLength={120}
        {...form.register('legalName')}
        error={errors.legalName?.message}
      />
      <SelectField
        label="Register"
        {...form.register('register')}
        error={errors.register && 'Choose one.'}
      >
        <option value="">Choose…</option>
        {REGISTERS.map((r) => (
          <option key={r} value={r}>
            {REGISTER[r]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Number in the register"
        hint="Without a register, the reference from HMRC."
        maxLength={20}
        {...form.register('registerNumber')}
        error={errors.registerNumber?.message}
      />
      <TextField
        label="HMRC reference for Gift Aid"
        optional
        hint="Leave this empty if the charity does not claim Gift Aid."
        maxLength={20}
        {...form.register('hmrcRef')}
        error={errors.hmrcRef?.message}
      />
      <TextField
        label="Payment account"
        hint="The number that starts with acct_, from the payment company. Each mosque needs its own."
        maxLength={80}
        spellCheck={false}
        {...form.register('providerAccount')}
        error={errors.providerAccount?.message}
      />
      <TextField
        label="Last four digits of the bank account"
        hint="Only these four, so that people can tell which account is meant."
        inputMode="numeric"
        maxLength={4}
        {...form.register('bankEnding')}
        error={errors.bankEnding?.message}
      />
      <TextField
        label="Where the trustees’ decision is written"
        hint="Such as the minutes of a meeting, with their date."
        maxLength={300}
        {...form.register('authority')}
        error={errors.authority?.message}
      />
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}

function Funds() {
  const { mosqueId, may } = useSite();
  const query = useInfiniteQuery(fundsQuery(mosqueId));
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="Funds">
      <p className="mb-4 max-w-2xl text-quiet">
        A fund says what its money may be spent on. Its rules never change. If they have to, close
        it and prepare another one.
      </p>
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          return (
            <>
              {!all.length && <Empty>No fund is prepared yet.</Empty>}
              <ul className="divide-y divide-line">
                {all.map((f) => (
                  <OneFund key={f.id} fund={f} />
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
      {adding ? (
        <FundForm onDone={() => setAdding(false)} />
      ) : (
        may('finance:prepare') && (
          <button type="button" className="button button-main mt-4" onClick={() => setAdding(true)}>
            Prepare a fund
          </button>
        )
      )}
    </Panel>
  );
}

function OneFund({ fund: f }: { fund: Fund }) {
  const { mosqueId, may } = useSite();
  const close = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/funds/{fundId}/closure', {
          params: { path: { mosqueId, fundId: f.id } },
        }),
      ),
    { refresh: [moneyKey(mosqueId)] },
  );
  const own = (other: { id: string; name: string }) =>
    other.id === f.id ? 'This fund itself' : other.name;
  return (
    <li className="py-4 first:pt-0">
      <h3 className="text-lg">
        {f.name}
        <span className="text-quiet">
          {' · '}
          {KIND[f.kind]}
          {f.closedAt && ` · Closed ${momentText(f.closedAt)}`}
        </span>
      </h3>
      <p className="my-1 max-w-2xl whitespace-pre-line">{f.rules}</p>
      <Facts
        facts={[
          ...(f.decidedBy ? [['Decided by', f.decidedBy] as const] : []),
          ...(f.decision ? [['Written in', f.decision] as const] : []),
          ['Card fees', own(f.feesFrom)],
          ['Gift Aid', f.giftAidTo ? own(f.giftAidTo) : 'None is claimed'],
          ...(f.result === 'approved'
            ? [['At the bank', <Money key="bank" pence={f.bankPence} />] as const]
            : []),
        ]}
      />
      <Standing what="fund" item={f} name={f.name}>
        <p>
          These rules never change after your approval, and everybody who gives can read them.
          Compare them with what the named person decided.
        </p>
      </Standing>
      {f.result === 'approved' &&
        !f.closedAt &&
        (may('finance:prepare') || may('finance:review')) && (
          <div className="mt-3">
            <Confirm
              open={
                <>
                  Close this fund<span className="sr-only">: {f.name}</span>
                </>
              }
              title={`Close ${f.name}?`}
              act="Close it now"
              busy={close.isPending}
              run={() => close.mutateAsync(undefined)}
            >
              <p>
                Nobody can give to it any more, and it cannot be opened again. Its money stays in
                the book, and you can still spend it by its rules.
              </p>
            </Confirm>
          </div>
        )}
    </li>
  );
}

type FundTyped = Record<
  'name' | 'kind' | 'rules' | 'decidedBy' | 'decision' | 'feesFrom' | 'giftAidTo',
  string
>;
/** No answer about Gift Aid is not the same as "none", so the empty choice is refused. */
const NONE = 'none';
function FundForm({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const funds = useOpenFunds(mosqueId);
  const send = useWrite(
    (body: Shape<'FundInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/funds', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<FundTyped, Shape<'FundInput'>>(
    FundInput,
    {
      name: '',
      kind: '',
      rules: '',
      decidedBy: '',
      decision: '',
      feesFrom: '',
      giftAidTo: '',
    },
    {
      refused: send.error,
      shape: ({ decidedBy, decision, giftAidTo, ...v }) => ({
        ...v,
        decidedBy: orNone(decidedBy),
        decision: orNone(decision),
        giftAidTo: giftAidTo === NONE ? null : giftAidTo || undefined,
      }),
    },
  );
  const { errors } = form.formState;
  const general = form.watch('kind') === 'general';
  return (
    <form
      noValidate
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <TextField
        label="Name of the fund"
        maxLength={80}
        {...form.register('name')}
        error={errors.name?.message}
      />
      <ChoiceField
        type="radio"
        legend="What kind"
        options={FUND_KINDS.map((k) => [k, KIND[k], KIND_HELP[k]] as const)}
        {...form.register('kind')}
        error={errors.kind && 'Choose one.'}
      />
      <AreaField
        label="What it may be spent on"
        hint="Everybody who gives reads this."
        maxLength={600}
        {...form.register('rules')}
        error={errors.rules?.message}
      />
      <TextField
        label="Who decided these rules"
        optional={general}
        hint="A qualified person, such as the imam for zakat. Everybody who gives sees this name, so ask them first."
        maxLength={120}
        {...form.register('decidedBy')}
        error={errors.decidedBy?.message}
      />
      <TextField
        label="Where that decision is written"
        optional={general}
        maxLength={300}
        {...form.register('decision')}
        error={errors.decision?.message}
      />
      <SelectField
        label="Which fund pays the card fees"
        hint="Ask the person above. For zakat this is often another fund."
        {...form.register('feesFrom')}
        error={errors.feesFrom && 'Choose one.'}
      >
        <option value="">Choose…</option>
        <option value="itself">This fund itself</option>
        {funds
          .filter((f) => f.feesFrom.id === f.id)
          .map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
      </SelectField>
      <SelectField
        label="Which fund receives the Gift Aid"
        {...form.register('giftAidTo')}
        error={errors.giftAidTo && 'Choose one.'}
      >
        <option value="">Choose…</option>
        <option value={NONE}>None. Do not offer Gift Aid.</option>
        <option value="itself">This fund itself</option>
        {funds.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </SelectField>
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}
const KIND_HELP = {
  general: 'For any purpose of the charity.',
  restricted: 'Only for what its rules say.',
  zakat: 'Only for the people whom the named person may give zakat to.',
} as const;

function Campaigns() {
  const { mosqueId, may } = useSite();
  const query = useInfiniteQuery(campaignsQuery(mosqueId));
  const [adding, setAdding] = useState(false);
  const funds = useOpenFunds(mosqueId);
  return (
    <Panel title="Campaigns">
      <p className="mb-4 max-w-2xl text-quiet">
        What people can choose on the giving page. Each one belongs to one fund and has an end.
      </p>
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          return (
            <>
              {!all.length && <Empty>No campaign is prepared yet.</Empty>}
              <ul className="divide-y divide-line">
                {all.map((c) => (
                  <OneCampaign key={c.id} campaign={c} />
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
      {adding ? (
        <CampaignForm funds={funds} onDone={() => setAdding(false)} />
      ) : (
        may('finance:prepare') &&
        (funds.length ? (
          <button type="button" className="button button-main mt-4" onClick={() => setAdding(true)}>
            Prepare a campaign
          </button>
        ) : (
          <p className="mt-4">A campaign needs a fund that is approved and open.</p>
        ))
      )}
    </Panel>
  );
}

function OneCampaign({ campaign: c }: { campaign: Shape<'Campaign'> }) {
  const { mosqueId, may } = useSite();
  const stop = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/campaigns/{campaignId}/stop', {
          params: { path: { mosqueId, campaignId: c.id } },
        }),
      ),
    { refresh: [moneyKey(mosqueId)] },
  );
  const canStop = c.state === 'open' || c.state === 'not_open';
  return (
    <li className="py-4 first:pt-0">
      <h3 className="text-lg">
        {c.title}
        <span className="text-quiet">
          {' · '}
          {STATE[c.state]}
        </span>
      </h3>
      <p className="my-1 max-w-2xl whitespace-pre-line">{c.about}</p>
      <Facts
        facts={[
          ['Fund', c.fund.name],
          ['Open', `${momentText(c.opensAt)} to ${momentText(c.closesAt)}`],
          [
            'One gift',
            <span key="limits">
              <Money pence={c.leastPence} /> to <Money pence={c.mostPence} />
            </span>,
          ],
          ...(c.stoppedAt
            ? [['Stopped', `${c.stoppedBy ?? 'Somebody'}, ${momentText(c.stoppedAt)}`] as const]
            : []),
        ]}
      />
      <Standing what="campaign" item={c} name={c.title}>
        <p>
          People can give to it from {momentText(c.opensAt)} until {momentText(c.closesAt)}. Check
          that the words promise nothing that the rules of {c.fund.name} do not allow.
        </p>
      </Standing>
      {canStop && (may('finance:prepare') || may('finance:review')) && (
        <div className="mt-3">
          <Confirm
            open={
              <>
                Stop this campaign<span className="sr-only">: {c.title}</span>
              </>
            }
            title={`Stop ${c.title}?`}
            act="Stop it now"
            busy={stop.isPending}
            run={() => stop.mutateAsync(undefined)}
          >
            <p>
              Nobody can start a gift from now on, and it cannot be started again. Payment pages
              that are open close within about a minute. A gift paid before that still counts.
            </p>
          </Confirm>
        </div>
      )}
    </li>
  );
}

interface CampaignTyped extends Record<'fundId' | 'title' | 'about' | 'least' | 'most', string> {
  opens: { date: string; time: string };
  closes: { date: string; time: string };
}
const LIMITS = `From ${pounds(LEAST_GIFT_PENCE)} to ${pounds(MOST_GIFT_PENCE)}.`;
function CampaignForm({ funds, onDone }: { funds: Fund[]; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'CampaignInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/campaigns', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const moment = ({ date, time }: { date: string; time: string }) => ({
    date,
    time: timeInput(time),
  });
  const form = useStaffForm<CampaignTyped, Shape<'CampaignInput'>>(
    CampaignInput,
    {
      fundId: funds.length === 1 ? (funds[0]?.id ?? '') : '',
      title: '',
      about: '',
      least: typedAmount(LEAST_GIFT_PENCE),
      most: typedAmount(MOST_GIFT_PENCE),
      opens: { date: '', time: '' },
      closes: { date: '', time: '' },
    },
    {
      refused: send.error,
      shape: ({ least, most, opens, closes, ...v }) => ({
        ...v,
        leastPence: amountOf(least),
        mostPence: amountOf(most),
        opens: moment(opens),
        closes: moment(closes),
      }),
    },
  );
  const errors = form.formState.errors as typeof form.formState.errors & {
    leastPence?: object;
    mostPence?: object;
  };
  const amountWrong = `${AMOUNT_WRONG} ${LIMITS}`;
  return (
    <form
      noValidate
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <SelectField label="Fund" {...form.register('fundId')} error={errors.fundId && 'Choose one.'}>
        <option value="">Choose…</option>
        {funds.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Title"
        hint="People choose it by this name, and it is on the payment page."
        maxLength={80}
        {...form.register('title')}
        error={errors.title?.message}
      />
      <AreaField
        label="What it is for"
        hint="Say what happens with the money. Promise nothing that the fund does not allow."
        maxLength={1000}
        {...form.register('about')}
        error={errors.about?.message}
      />
      <div className="flex flex-wrap gap-x-6">
        <TextField
          label="Smallest gift in pounds"
          hint={LIMITS}
          inputMode="decimal"
          maxLength={12}
          {...form.register('least')}
          error={errors.leastPence && amountWrong}
        />
        <TextField
          label="Largest gift in pounds"
          hint={LIMITS}
          inputMode="decimal"
          maxLength={12}
          {...form.register('most')}
          error={errors.mostPence && amountWrong}
        />
      </div>
      <div className="flex flex-wrap gap-x-6">
        <WhenFields form={form} at="opens." dateLabel="Opens on" timeLabel="Time (UK)" />
      </div>
      <div className="flex flex-wrap gap-x-6">
        <WhenFields form={form} at="closes." dateLabel="Ends on" timeLabel="Ends at (UK time)" />
      </div>
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}
