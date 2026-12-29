'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ModuleUpdate } from '@mosque/contracts';
import { addDays } from '@mosque/domain';
import {
  AreaField,
  Confirm,
  DateField,
  Loaded,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, Refused, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { endOfDate, lastDateBefore, shortDate, today } from '@/lib/staff-time';

type Module = Shape<'ModuleView'>;
type Update = Shape<'ModuleUpdate'>;

const TEXT: Record<Module['module'], [string, string]> = {
  community: ['Community', 'Registration for events, waiting lists, shifts and reminders.'],
  operations: ['Rooms and repairs', 'Room bookings, equipment, maintenance and appointments.'],
  education: ['Classes', 'Class registers and progress, seen only by a verified guardian.'],
  care: ['Private help', 'Requests for a call back, handled by named people only.'],
  finance: ['Donations', 'Funds, card payments, Gift Aid records and two-person payments.'],
};

export default function Services() {
  const site = useSite();
  const key = ['services', site.mosqueId];
  const path = { mosqueId: site.mosqueId };
  const modules = useQuery({
    queryKey: key,
    queryFn: () => ask(api.GET('/v1/mosques/{mosqueId}/modules', { params: { path } })),
  });
  return (
    <>
      <PageHead title="Services">
        Each service stays off until the people responsible have approved it. Record who approved it
        and what they checked.
      </PageHead>
      <Loaded query={modules}>
        {({ items }) =>
          items.map((m) => <OneService key={m.module} module={m} refresh={[key]} path={path} />)
        }
      </Loaded>
    </>
  );
}

interface Typed {
  approvedByName: string;
  approvedByRole: string;
  evidence: string;
  review: string;
}
function OneService({
  module: m,
  refresh,
  path,
}: {
  module: Module;
  refresh: unknown[][];
  path: { mosqueId: string };
}) {
  const [open, setOpen] = useState(false);
  const [name, about] = TEXT[m.module];
  const change = useWrite(
    (body: Update) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/modules/{module}', {
          params: { path: { ...path, module: m.module } },
          body,
        }),
      ),
    { refresh, done: () => setOpen(false) },
  );
  const form = useStaffForm<Typed, Update>(
    ModuleUpdate,
    { approvedByName: '', approvedByRole: '', evidence: '', review: addDays(today(), 364) },
    {
      refused: change.error,
      shape: ({ review, ...rest }) => ({ ...rest, enabled: true, reviewDue: endOfDate(review) }),
    },
  );
  const waiting = change.error instanceof Refused && change.error.code === 'people_wait';
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  return (
    <Panel title={name}>
      <p>{about}</p>
      <p className="mt-2 font-semibold">{m.enabled ? 'On' : 'Off'}</p>
      {m.enabled && (
        <>
          <p className="text-quiet">
            Approved by {m.approvedByName}, {m.approvedByRole}.{' '}
            {m.reviewDue && `Review by ${shortDate(lastDateBefore(m.reviewDue))}.`}
          </p>
          <p className="mb-3 whitespace-pre-line text-quiet">{m.evidence}</p>
          <Confirm
            open={`Switch ${name} off`}
            title={`Switch ${name} off?`}
            act={waiting ? 'Switch it off although people wait' : 'Switch it off'}
            busy={change.isPending}
            run={() =>
              change.mutateAsync({ enabled: false, ...(waiting ? { peopleWait: true } : {}) })
            }
          >
            <p>Nobody can use it from that moment. Its records are kept.</p>
            {waiting && (
              <p>
                <strong>People are waiting for a call.</strong> They could not follow their request
                or take it back while this is off.
              </p>
            )}
          </Confirm>
        </>
      )}
      {!m.enabled && !open && (
        <button type="button" className="button mt-2" onClick={() => setOpen(true)}>
          Record an approval for {name}
        </button>
      )}
      {!m.enabled && open && (
        <form
          noValidate
          className="mt-3"
          onSubmit={(e) => void form.handleSubmit((b) => change.mutate(b))(e)}
        >
          <TextField
            label="Who approved it"
            hint="A named person with the authority, such as a trustee."
            {...form.register('approvedByName')}
            error={errors.approvedByName?.message}
          />
          <TextField
            label="Their position"
            {...form.register('approvedByRole')}
            error={errors.approvedByRole?.message}
          />
          <AreaField
            label="What they checked"
            hint="Such as the meeting date, the risk assessment and the policy. Do not name people who use the service."
            {...form.register('evidence')}
            error={errors.evidence?.message}
          />
          <DateField
            chosen={form.watch('review')}
            label="Review it by"
            {...form.register('review')}
            error={errors.reviewDue && 'Choose a date that is still to come.'}
          />
          <Refusal error={change.error} />
          <div className="mt-3 flex flex-wrap gap-3">
            <Submit busy={change.isPending}>Switch {name} on</Submit>
            <button type="button" className="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}
