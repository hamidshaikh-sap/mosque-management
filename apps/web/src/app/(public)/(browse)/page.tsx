import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { outwardCode } from '@mosque/domain';
import { GoToChosen } from '@/components/public/go-to-chosen';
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
  const box = 'size-5 shrink-0 accent-gold';
  // A bare first visit opens on the visitor's own mosque. "Change mosque" adds ?choose=1.
  const bare = Object.keys(asked).length === 0;
  return (
    <>
      {bare && <GoToChosen />}
      <section className="on-pine bg-pine text-cream">
        <SearchForm className="mx-auto max-w-3xl px-4 pt-12 pb-14 sm:px-6 sm:pt-20 sm:pb-24">
          <h1 className="text-4xl leading-tight sm:text-6xl">{t('choose')}</h1>
          <p className="mt-3 max-w-[40ch] text-lg text-cream/90">{t('lead')}</p>
          <label htmlFor="q" className="mt-8 block font-semibold">
            {t('field')}
          </label>
          <div className="relative mt-2">
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              maxLength={80}
              autoComplete="off"
              aria-describedby="hint"
              className="field field-hero pe-36"
            />
            <button className="button button-main absolute inset-y-2 end-2 rounded-full px-6">
              {t('submit')}
            </button>
          </div>
          <p id="hint" className="mt-2 text-cream/90">
            {t('hint')}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <label className="toggle">
              <input
                type="checkbox"
                name="womensSpace"
                value="yes"
                defaultChecked={womensSpace}
                className={box}
              />
              {t('womensSpace')}
            </label>
            <label className="toggle">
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
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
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
