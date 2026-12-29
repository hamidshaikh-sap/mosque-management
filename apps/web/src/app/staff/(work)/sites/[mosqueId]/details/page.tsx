'use client';
import { useQuery } from '@tanstack/react-query';
import { SiteProfileUpdate } from '@mosque/contracts';
import {
  AreaField,
  Loaded,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { LogoPanel } from '@/components/staff/logo-panel';
import { useSite } from '@/components/staff/shell';
import { NAMES, type Language } from '@/i18n/names';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';

// The form shows every field, so an emptied one is a mistake to correct and not a field left out.
const WholeProfile = SiteProfileUpdate.required();
type Profile = Shape<'SiteProfile'>;
type Update = Required<Shape<'SiteProfileUpdate'>>;

const FACILITIES = [
  ['womensSpace', 'Women’s space'],
  ['familySpace', 'Family space'],
  ['stepFreeAccess', 'Step-free access'],
  ['accessibleWashroom', 'Accessible washroom'],
  ['parking', 'Parking'],
  ['wudu', 'Wudu area'],
] as const;
const VISIT = [
  ['mainEntrance', 'Main entrance', 'Where it is and when it opens.'],
  ['womensEntrance', 'Women’s entrance', ''],
  ['stepFreeRoute', 'Step-free route', 'From the street to the prayer hall.'],
  ['parking', 'Parking', ''],
] as const;

export default function Details() {
  const site = useSite();
  const key = ['site', site.mosqueId];
  const profile = useQuery({
    queryKey: key,
    queryFn: () =>
      ask(api.GET('/v1/mosques/{mosqueId}', { params: { path: { mosqueId: site.mosqueId } } })),
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <PageHead title="Mosque details">
        Visitors see these at once. Say only what somebody at the mosque has checked.
      </PageHead>
      <Loaded query={profile}>
        {(p) => (
          <>
            {p.status !== 'listed' && (
              <div className="mb-6">
                <Note>
                  {p.status === 'pending'
                    ? 'Visitors cannot see this mosque yet. The network team lists it after their checks.'
                    : 'This mosque is suspended. Visitors cannot see it. Contact the network team.'}
                </Note>
              </div>
            )}
            <LogoPanel profile={p} refresh={key} />
            <ProfileForm profile={p} refresh={key} />
          </>
        )}
      </Loaded>
    </>
  );
}

type Typed = Pick<Profile, keyof Update>;

function ProfileForm({ profile, refresh }: { profile: Profile; refresh: unknown[] }) {
  const save = useWrite(
    (body: Update) =>
      ask(
        api.PATCH('/v1/mosques/{mosqueId}', {
          params: { path: { mosqueId: profile.id } },
          body,
        }),
      ),
    { refresh: [refresh, ['me']] },
  );
  const { name, locality, outward, address, phone, languages, facilities, visit } = profile;
  const form = useStaffForm<Typed, Update>(
    WholeProfile,
    { name, locality, outward, address, phone, languages, facilities, visit },
    {
      refused: save.error,
      shape: (v) => ({ ...v, outward: v.outward.trim().toUpperCase() }),
    },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      onChange={() => save.isSuccess && save.reset()}
      onSubmit={(e) => void form.handleSubmit((b) => save.mutate(b))(e)}
    >
      <Panel title="Name and contact">
        <TextField label="Name" {...form.register('name')} error={errors.name?.message} />
        <TextField label="Address" {...form.register('address')} error={errors.address?.message} />
        <TextField label="Town" {...form.register('locality')} error={errors.locality?.message} />
        <TextField
          label="First half of the postcode"
          hint="Such as M14. Visitors search with it."
          {...form.register('outward')}
          error={errors.outward && 'Use only the first half, such as M14.'}
        />
        <TextField
          type="tel"
          label="Office phone"
          hint="Shown on every screen when times are missing or cannot be checked."
          {...form.register('phone')}
          error={errors.phone?.message}
        />
        <TextField
          type="tel"
          label="Urgent phone, including for a funeral"
          optional
          hint="A number that somebody answers out of hours."
          {...form.register('visit.urgentContact')}
          error={errors.visit?.urgentContact?.message}
        />
        <AreaField
          label="Office hours"
          optional
          hint="When somebody answers the office phone, and what to do at other times."
          maxLength={300}
          {...form.register('visit.officeHours')}
          error={errors.visit?.officeHours?.message}
        />
      </Panel>
      <Panel title="Facilities">
        <p className="mb-3 text-quiet">
          Choose “Not confirmed” unless somebody has checked. Visitors then see those words.
        </p>
        <div className="grid gap-x-8 sm:grid-cols-2">
          {FACILITIES.map(([key, label]) => (
            <fieldset key={key} className="border-t border-line py-3">
              <legend className="float-start mb-1 w-full font-semibold">{label}</legend>
              <div className="clear-both flex flex-wrap gap-x-5">
                {(
                  [
                    ['yes', 'Yes'],
                    ['no', 'No'],
                    ['unknown', 'Not confirmed'],
                  ] as const
                ).map(([value, text]) => (
                  <label key={value} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      value={value}
                      className="size-5 accent-leaf"
                      {...form.register(`facilities.${key}`)}
                    />
                    {text}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </Panel>
      <Panel title="Visiting">
        {VISIT.map(([key, label, hint]) => (
          <AreaField
            key={key}
            label={label}
            optional
            rows={2}
            hint={hint}
            {...form.register(`visit.${key}`)}
            error={errors.visit?.[key]?.message}
          />
        ))}
        <AreaField
          label="For a first visit"
          optional
          rows={5}
          hint="What to wear, where to leave shoes, who to ask. Write for someone who has never been to a mosque."
          {...form.register('visit.firstVisit')}
          error={errors.visit?.firstVisit?.message}
        />
        <fieldset className="border-t border-line py-3">
          <legend className="float-start mb-1 w-full font-semibold">Languages spoken here</legend>
          <div className="clear-both flex flex-wrap gap-x-6">
            {(Object.keys(NAMES) as Language[]).map((l) => (
              <label key={l} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  value={l}
                  className="size-5 accent-leaf"
                  {...form.register('languages')}
                />
                <span lang={l}>{NAMES[l]}</span>
              </label>
            ))}
          </div>
          {errors.languages && <p className="font-medium text-alert">Choose at least one.</p>}
        </fieldset>
      </Panel>
      <Refusal error={save.error} />
      {save.isSuccess && <Note tone="good">Saved. Visitors see this now.</Note>}
      <div className="mt-4">
        <Submit busy={save.isPending}>Save changes</Submit>
      </div>
    </form>
  );
}
