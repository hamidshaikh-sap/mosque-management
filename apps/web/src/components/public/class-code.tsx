'use client';
import { useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { longDate, ltr } from '@/lib/format';
import { api, ask, useWrite } from '@/lib/staff-api';
import { Fresh, SignedIn, Trouble } from './member';

/** A code that helps the safeguarding lead find this account. It opens nothing by itself. */
export function ClassCode(props: { slug: string; zone: string }) {
  const t = useTranslations('classes');
  return (
    <Fresh>
      <SignedIn invite={t('signIn')}>{() => <Code {...props} />}</SignedIn>
    </Fresh>
  );
}

function Code({ slug, zone }: { slug: string; zone: string }) {
  const t = useTranslations();
  const get = useWrite(() =>
    ask(api.POST('/v1/me/mosques/{slug}/introduction', { params: { path: { slug } } })),
  );
  if (!get.data)
    return (
      <>
        <button
          type="button"
          className="button button-main"
          onClick={() => {
            if (!get.isPending) get.mutate(undefined);
          }}
        >
          {get.isPending ? t('account.loading') : t('classes.get')}
        </button>
        <Trouble error={get.error} />
      </>
    );
  const { code, expiresAt } = get.data;
  const end = Date.parse(expiresAt);
  return (
    <div role="status" className="max-w-md rounded-md border border-line bg-paper p-4 sm:p-5">
      <h3 className="text-lg">{t('classes.code')}</h3>
      {/* Read out letter by letter, and copied to another screen by hand. */}
      <p dir="ltr" className="clock my-1 text-4xl font-semibold tracking-[0.2em]">
        {code}
      </p>
      <p>
        {t('classes.until', {
          time: ltr(localClockAt(end, zone)),
          date: longDate(t, localDateAt(end, zone)),
        })}
      </p>
      <p className="mt-2">{t('classes.codeHelp')}</p>
    </div>
  );
}
