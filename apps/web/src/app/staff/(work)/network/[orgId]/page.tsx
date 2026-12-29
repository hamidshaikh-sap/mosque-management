'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { SiteInput } from '@mosque/contracts';
import { Access, type AccessCalls } from '@/components/staff/access';
import { Empty, Loaded, PageHead, Panel, Refusal, Submit, TextField } from '@/components/staff/kit';
import { Main } from '@/components/staff/shell';
import { OPERATOR_STATUS, SITE_STATUS, StatusChange } from '@/components/staff/status';
import { api, ask, useMe, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { operatorsKey, operatorsQuery } from '@/lib/staff-queries';

type Operator = Shape<'Operator'>;
type Site = Operator['sites'][number];
const NATION = {
  england_wales: 'England and Wales',
  scotland: 'Scotland',
  northern_ireland: 'Northern Ireland',
} as const;

export default function OneOperator() {
  const { orgId } = useParams<{ orgId: string }>();
  const operators = useQuery(operatorsQuery);
  return (
    <Main>
      <Loaded query={operators}>
        {({ items }) => {
          const operator = items.find((o) => o.id === orgId);
          return operator ? (
            <Details operator={operator} />
          ) : (
            <PageHead title="There is no such operator">
              <Link href="/network">See all operators</Link>
            </PageHead>
          );
        }}
      </Loaded>
    </Main>
  );
}

function Details({ operator: o }: { operator: Operator }) {
  const me = useMe();
  const mayVerify = me.network.includes('registry:verify');
  const maySuspend = me.network.includes('registry:suspend');
  const setStatus = (status: 'verified' | 'suspended') => (note: string) =>
    ask(
      api.PUT('/v1/network/operators/{orgId}/status', {
        params: { path: { orgId: o.id } },
        body: { status, note },
      }),
    );
  return (
    <>
      <PageHead title={o.name}>
        <Link href="/network">All operators</Link>
      </PageHead>
      <Panel title={OPERATOR_STATUS[o.status]}>
        <dl className="mb-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {[
            ['Legal name', o.legalName],
            ['Registered in', NATION[o.nation]],
            ['Charity register number', o.registerNumber ?? 'Not given'],
            ['Email for privacy questions', o.privacyContact],
          ].map(([name, value]) => (
            <div key={name}>
              <dt className="text-[0.93em] text-quiet">{name}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-3">
          {mayVerify && o.status !== 'verified' && (
            <StatusChange
              act={o.status === 'suspended' ? 'Restore this operator' : 'Record the checks'}
              hint="Such as the register entry, the trustees’ authority and the date. Never copy identity documents here."
              refresh={[operatorsKey]}
              run={setStatus('verified')}
            />
          )}
          {maySuspend && o.status !== 'suspended' && (
            <StatusChange
              act="Suspend this operator"
              danger
              hint="All its mosques disappear from public pages at once."
              refresh={[operatorsKey]}
              run={setStatus('suspended')}
            />
          )}
        </div>
      </Panel>
      <Panel title="Mosques">
        {o.sites.length === 0 && <Empty>No mosques yet.</Empty>}
        <ul>
          {o.sites.map((s) => (
            <OneSite key={s.id} site={s} operator={o} />
          ))}
        </ul>
        {mayVerify && <NewSite orgId={o.id} />}
      </Panel>
      {mayVerify && <Administrators orgId={o.id} />}
    </>
  );
}

function OneSite({ site: s, operator }: { site: Site; operator: Operator }) {
  const me = useMe();
  const setStatus = (status: 'listed' | 'suspended') => (note: string) =>
    ask(
      api.PUT('/v1/network/mosques/{mosqueId}/status', {
        params: { path: { mosqueId: s.id } },
        body: { status, note },
      }),
    );
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-3">
      <div className="min-w-60 flex-1">
        <strong>{s.name}</strong>, {s.locality}
        <span className="block text-quiet">{SITE_STATUS[s.status]}</span>
      </div>
      {me.network.includes('registry:verify') &&
        s.status !== 'listed' &&
        (operator.status === 'verified' ? (
          <StatusChange
            act={`Make ${s.name} public`}
            hint="Such as who confirmed the address, the phone number and the right to show the timetable."
            refresh={[operatorsKey]}
            run={setStatus('listed')}
          />
        ) : (
          <span className="text-quiet">Check the operator first.</span>
        ))}
      {me.network.includes('registry:suspend') && s.status === 'listed' && (
        <StatusChange
          act={`Suspend ${s.name}`}
          danger
          hint="It disappears from public pages at once."
          refresh={[operatorsKey]}
          run={setStatus('suspended')}
        />
      )}
    </li>
  );
}

type Input = Shape<'SiteInput'>;
function NewSite({ orgId }: { orgId: string }) {
  const [open, setOpen] = useState(false);
  const add = useWrite(
    (body: Input) =>
      ask(api.POST('/v1/network/operators/{orgId}/mosques', { params: { path: { orgId } }, body })),
    {
      refresh: [operatorsKey],
      done: () => {
        setOpen(false);
        form.reset();
      },
    },
  );
  const form = useStaffForm<Input, Input>(
    SiteInput,
    { name: '', slug: '', locality: '', outward: '', address: '', phone: '' },
    {
      refused: add.error,
      shape: (v) => ({ ...v, outward: v.outward.trim().toUpperCase(), slug: v.slug.trim() }),
    },
  );
  const { errors } = form.formState;
  if (!open)
    return (
      <button type="button" className="button mt-4" onClick={() => setOpen(true)}>
        Add a mosque
      </button>
    );
  return (
    <form
      noValidate
      className="mt-5"
      onSubmit={(e) => void form.handleSubmit((b) => add.mutate(b))(e)}
    >
      <h3 className="mb-3 text-lg">Add a mosque</h3>
      <TextField label="Mosque name" {...form.register('name')} error={errors.name?.message} />
      <TextField
        label="Web address"
        hint="Small letters, numbers and hyphens, such as example-north. People print it, so it does not change."
        {...form.register('slug')}
        error={errors.slug && 'Use small letters, numbers and hyphens only.'}
      />
      <TextField label="Address" {...form.register('address')} error={errors.address?.message} />
      <TextField label="Town" {...form.register('locality')} error={errors.locality?.message} />
      <TextField
        label="First half of the postcode"
        hint="Such as M14."
        {...form.register('outward')}
        error={errors.outward && 'Use only the first half, such as M14.'}
      />
      <TextField
        type="tel"
        label="Office phone"
        {...form.register('phone')}
        error={errors.phone?.message}
      />
      <Refusal error={add.error} />
      <div className="mt-3 flex flex-wrap gap-3">
        <Submit busy={add.isPending}>Add the mosque</Submit>
        <button type="button" className="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Administrators({ orgId }: { orgId: string }) {
  const path = { orgId };
  const calls: AccessCalls = {
    key: ['network-access', orgId],
    invite: (body) =>
      ask(api.POST('/v1/network/operators/{orgId}/invitations', { params: { path }, body })),
    revoke: (grantId) =>
      ask(
        api.DELETE('/v1/network/operators/{orgId}/grants/{grantId}', {
          params: { path: { ...path, grantId } },
        }),
      ),
    cancel: (invitationId) =>
      ask(
        api.DELETE('/v1/network/operators/{orgId}/invitations/{invitationId}', {
          params: { path: { ...path, invitationId } },
        }),
      ),
  };
  const access = useQuery({
    queryKey: calls.key,
    queryFn: () => ask(api.GET('/v1/network/operators/{orgId}/access', { params: { path } })),
  });
  return (
    <Access
      query={access}
      calls={calls}
      roles={['operator_admin']}
      inviteTitle="Invite an operator administrator"
    />
  );
}
