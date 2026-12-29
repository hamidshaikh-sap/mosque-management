import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { outwardCode } from '@mosque/domain';
import { Results } from '@/components/public/results';
import { SearchForm } from '@/components/public/search-form';
import { findMosques } from '@/lib/server-api';

type Search = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

export default async function Find({ searchParams }: { searchParams: Promise<Search> }) {
  const asked = await searchParams;
  const q = one(asked.q).trim().slice(0, 80);
  const womensSpace = one(asked.womensSpace) === 'yes';
  const stepFreeAccess = one(asked.stepFreeAccess) === 'yes';
  const query: Record<string, string> = {
    ...(q ? { q } : {}),
    ...(womensSpace ? { womensSpace: 'yes' } : {}),
    ...(stepFreeAccess ? { stepFreeAccess: 'yes' } : {}),
  };
  // Drop the part of a postcode that points to a few homes, and drop it from the address bar too.
  const district = outwardCode(q);
  if (district && district.length < q.replace(/[^A-Za-z0-9]/g, '').length)
    redirect(`/?${new URLSearchParams({ ...query, q: district }).toString()}`);

  const cursor = one(asked.cursor);
  const found = await findMosques({ ...query, ...(cursor ? { cursor } : {}) });
  const t = await getTranslations('find');
  const box = 'size-6 shrink-0 accent-gold';
  return (
    <>
      <section className="on-pine bg-pine text-cream">
        <SearchForm className="mx-auto max-w-5xl px-4 pt-8 pb-8 sm:px-6">
          <h1 className="max-w-[18ch] text-3xl leading-tight sm:text-5xl">{t('title')}</h1>
          <label htmlFor="q" className="mt-6 block font-semibold">
            {t('field')}
          </label>
          <div className="mt-1 flex max-w-2xl flex-wrap gap-3">
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              maxLength={80}
              autoComplete="off"
              aria-describedby="hint"
              className="field max-w-md flex-1"
            />
            <button className="button">{t('submit')}</button>
          </div>
          <p id="hint" className="mt-1">
            {t('hint')}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-6">
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="womensSpace"
                value="yes"
                defaultChecked={womensSpace}
                className={box}
              />
              {t('womensSpace')}
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="stepFreeAccess"
                value="yes"
                defaultChecked={stepFreeAccess}
                className={box}
              />
              {t('stepFreeAccess')}
            </label>
          </div>
        </SearchForm>
      </section>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <Results
          key={JSON.stringify([query, cursor])}
          query={{ ...query, ...(cursor ? { cursor } : {}) }}
          initial={found.items}
          nextCursor={found.nextCursor}
          drawnAt={found.now}
        />
      </div>
    </>
  );
}
