'use client';
import { useId, useState } from 'react';
import { LOGO_BYTES, LOGO_TYPES } from '@mosque/contracts';
import { Note, Panel, Refusal, Submit } from '@/components/staff/kit';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';

type Profile = Shape<'SiteProfile'>;
type LogoType = (typeof LOGO_TYPES)[number];

/** The file's contents, base64 encoded, for the API. */
function read(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result.replace(/^data:[^,]*,/, ''))
        : reject(new Error('The file could not be read.'));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

/** Checked here so a mistake shows at once; the API checks the file itself again. */
function problemWith(file: File | undefined): string | null {
  if (!file) return 'Choose the logo file first.';
  if (!(LOGO_TYPES as readonly string[]).includes(file.type))
    return 'Choose a PNG, JPEG or WebP image. Other files, including SVG, are not taken.';
  if (file.size > LOGO_BYTES)
    return `This file is ${Math.ceil(file.size / 1024)} KB. Make it 200 KB or smaller, for example by saving it at 600 pixels wide.`;
  return null;
}

export function LogoPanel({ profile, refresh }: { profile: Profile; refresh: unknown[] }) {
  const field = useId();
  const [file, setFile] = useState<File | undefined>();
  const [problem, setProblem] = useState<string | null>(null);
  const path = { params: { path: { mosqueId: profile.id } } };
  const save = useWrite(
    async (chosen: File) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/logo', {
          ...path,
          body: { mediaType: chosen.type as LogoType, image: await read(chosen) },
        }),
      ),
    { refresh: [refresh], done: () => setFile(undefined) },
  );
  const remove = useWrite(() => ask(api.DELETE('/v1/mosques/{mosqueId}/logo', path)), {
    refresh: [refresh],
  });
  return (
    <Panel title="Logo">
      <p className="mb-3 text-quiet">
        Shown beside the mosque’s name on its home page and on the hall screen. Use a PNG, JPEG or
        WebP image of up to 200 KB. A square logo on a plain or clear background looks best.
      </p>
      {profile.logo ? (
        <div className="mb-4 flex flex-wrap items-center gap-4">
          {/* The dark panel is where visitors see it, so it is checked against that. */}
          <span className="grid size-28 place-items-center rounded-md bg-night p-2">
            <img src={profile.logo} alt="The logo now shown" className="max-h-full max-w-full" />
          </span>
          <button
            type="button"
            className="button"
            aria-disabled={remove.isPending}
            onClick={() => !remove.isPending && remove.mutate()}
          >
            {remove.isPending ? 'Working…' : 'Stop showing the logo'}
          </button>
        </div>
      ) : (
        <p className="mb-4">No logo is shown yet.</p>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const found = problemWith(file);
          setProblem(found);
          if (!found && file) save.mutate(file);
        }}
      >
        <label htmlFor={field} className="mb-1 block font-semibold">
          {profile.logo ? 'A new logo' : 'The logo'}
        </label>
        <input
          id={field}
          type="file"
          accept={LOGO_TYPES.join(',')}
          aria-describedby={problem ? `${field}-problem` : undefined}
          aria-invalid={problem ? true : undefined}
          className="mb-3 block min-h-11 w-full max-w-md"
          onChange={(e) => {
            setFile(e.target.files?.[0]);
            setProblem(null);
            save.reset();
            remove.reset();
          }}
        />
        {problem && (
          <p id={`${field}-problem`} className="mb-3 font-semibold text-alert">
            {problem}
          </p>
        )}
        <Submit busy={save.isPending}>Show this logo</Submit>
      </form>
      <div className="mt-3 empty:hidden">
        {save.isSuccess && <Note tone="good">Visitors now see the new logo.</Note>}
        {remove.isSuccess && <Note tone="good">The logo is no longer shown.</Note>}
        <Refusal error={save.error ?? remove.error} />
      </div>
    </Panel>
  );
}
