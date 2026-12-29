'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { OperatorInput } from '@mosque/contracts';
import { addDays } from '@mosque/domain';
import {
  Empty,
  Loaded,
  PageHead,
  Panel,
  Refusal,
  SelectField,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { Main } from '@/components/staff/shell';
import { OPERATOR_STATUS, SITE_STATUS } from '@/components/staff/status';
import { api, ask, useMe, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { operatorsKey, operatorsQuery } from '@/lib/staff-queries';
import { shortDate, today } from '@/lib/staff-time';

type Operator = Shape<'Operator'>;
type Health = Operator['sites'][number]['timetable'];

const TODAY: Record<Health['today'], string> = {
  approved: 'Times approved today',
  withdrawn: 'Today’s times were taken down',
  expired: 'The source for today has run out',
  missing: 'No times for today',
};

export default function Network() {
  const me = useMe();
  const operators = useQuery(operatorsQuery);
  const [adding, setAdding] = useState(false);
  const mayVerify = me.network.includes('registry:verify');
  return (
    <Main>
      <PageHead
        title="Operators and mosques"
        action={
          mayVerify &&
          !adding && (
            <button type="button" className="button button-main" onClick={() => setAdding(true)}>
              Add an operator
            </button>
          )
        }
      >
        See which mosques keep their times up to date. This page never shows members, cases or
        money.
      </PageHead>
      {adding && <NewOperator onClose={() => setAdding(false)} />}
      <Loaded query={operators}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty>No operators yet.</Empty>
          ) : (
            items.map((o) => (
              <Panel key={o.id}>
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6">
                  <h2 className="text-xl">
                    <Link href={`/network/${o.id}`}>{o.name}</Link>
                  </h2>
                  <p
                    className={o.status === 'verified' ? 'text-quiet' : 'font-semibold text-alert'}
                  >
                    {OPERATOR_STATUS[o.status]}
                  </p>
                </div>
                {o.sites.length === 0 ? (
                  <p className="text-quiet">No mosques yet.</p>
                ) : (
                  <ul className="border-t border-line">
                    {o.sites.map((s) => (
                      <li
                        key={s.id}
                        className="grid gap-x-6 border-b border-line py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
                      >
                        <span>
                          <strong>{s.name}</strong>, {s.locality}
                          <span className="block text-quiet">{SITE_STATUS[s.status]}</span>
                        </span>
                        <Freshness health={s.timetable} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            ))
          )
        }
      </Loaded>
    </Main>
  );
}

function Freshness({ health }: { health: Health }) {
  const { today: now, approvedThrough } = health;
  const ends = approvedThrough !== null && approvedThrough < addDays(today(), 7);
  return (
    <span>
      <span className={now === 'approved' ? '' : 'font-semibold text-alert'}>{TODAY[now]}</span>
      {approvedThrough && (
        <span className={`block ${ends ? 'font-semibold text-alert' : 'text-quiet'}`}>
          Approved without a gap until {shortDate(approvedThrough)}
        </span>
      )}
    </span>
  );
}

type Input = Shape<'OperatorInput'>;
type Typed = { [K in keyof Required<Input>]: string };
function NewOperator({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const add = useWrite((body: Input) => ask(api.POST('/v1/network/operators', { body })), {
    refresh: [operatorsKey],
    done: ({ id }) => router.push(`/network/${id}`),
  });
  const form = useStaffForm<Typed, Input>(
    OperatorInput,
    { name: '', legalName: '', nation: 'england_wales', registerNumber: '', privacyContact: '' },
    { refused: add.error },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Add an operator">
      <p className="mb-4">
        The organisation that is legally responsible for one or more mosques. Nothing becomes public
        until you have checked it.
      </p>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => add.mutate(b))(e)}>
        <TextField label="Name" {...form.register('name')} error={errors.name?.message} />
        <TextField
          label="Legal name"
          hint="As it stands on the public register."
          {...form.register('legalName')}
          error={errors.legalName?.message}
        />
        <SelectField label="Where it is registered" {...form.register('nation')}>
          <option value="england_wales">England and Wales</option>
          <option value="scotland">Scotland</option>
          <option value="northern_ireland">Northern Ireland</option>
        </SelectField>
        <TextField
          label="Charity register number"
          optional
          {...form.register('registerNumber')}
          error={errors.registerNumber?.message}
        />
        <TextField
          type="email"
          label="Email for privacy questions"
          {...form.register('privacyContact')}
          error={errors.privacyContact?.message}
        />
        <Refusal error={add.error} />
        <div className="mt-3 flex flex-wrap gap-3">
          <Submit busy={add.isPending}>Add the operator</Submit>
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
