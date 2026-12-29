'use client';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { api, ask, Refused, useWrite } from '@/lib/staff-api';
import { Fresh, Loading, Trouble } from './member';

/** Looking changes nothing, because mail programs open links by themselves. One press stops. */
export const StopMessages = ({ link }: { link: string }) => (
  <Fresh>
    <Stop link={link} />
  </Fresh>
);

function Stop({ link }: { link: string }) {
  const t = useTranslations();
  const params = { path: { link } };
  const { queryKey, ...query } = queryOptions({
    queryKey: ['stop', link],
    queryFn: () => ask(api.GET('/v1/public/stop/{link}', { params, credentials: 'omit' })),
  });
  const choice = useQuery({ queryKey, ...query });
  const stop = useWrite(
    () => ask(api.POST('/v1/public/stop/{link}', { params, credentials: 'omit' })),
    { refresh: [queryKey] },
  );
  if (choice.isPending) return <Loading />;
  if (!choice.data)
    return choice.error instanceof Refused && choice.error.status < 500 && choice.error.status ? (
      <p>{t('stop.invalid')}</p>
    ) : (
      <Trouble error={choice.error} />
    );
  const { wanted, topic, channel, operator } = choice.data;
  return (
    <>
      <p className="text-lg">
        {t(`account.topic.${topic}`)} ({t(`account.channel.${channel}`)})
      </p>
      {wanted ? (
        <>
          <p className="mt-3">{t('stop.ask', { name: operator })}</p>
          <Trouble error={stop.error} />
          <button
            type="button"
            className="button button-main mt-4"
            aria-disabled={stop.isPending}
            onClick={() => {
              if (!stop.isPending) stop.mutate(undefined);
            }}
          >
            {t('stop.button')}
          </button>
        </>
      ) : (
        <p role="status" className="mt-3 border-s-4 border-leaf bg-paper px-4 py-3">
          {t(stop.isSuccess ? 'stop.done' : 'stop.already')}
        </p>
      )}
      <p className="mt-6">
        <a href="/account">{t('stop.other')}</a>
      </p>
    </>
  );
}
