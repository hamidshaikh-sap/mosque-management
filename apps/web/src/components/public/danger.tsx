import { useTranslations } from 'next-intl';
import { ltr } from '@/lib/format';
import { ABUSE_HELP, CHILDLINE, EMERGENCY, SAMARITANS } from '@/lib/helplines';
import { PhoneLink } from './phone';

/** The numbers for somebody in danger. They come before anything the mosque itself offers. */
export function Danger() {
  const t = useTranslations('help');
  return (
    <section className="border-s-4 border-alert bg-alert-paper px-4 py-3">
      <h2 className="text-xl">{t('danger')}</h2>
      <PhoneLink number={EMERGENCY} />
      <p>{t('silent', { number: ltr('55') })}</p>
      <ul className="mt-3 grid gap-2">
        <li>
          {t('talk')} <PhoneLink number={SAMARITANS} />
        </li>
        <li>
          {t('young')} <PhoneLink number={CHILDLINE} />
        </li>
        <li>
          <a href={ABUSE_HELP} rel="noreferrer" className="inline-block py-2">
            {t('abuse')}
          </a>
        </li>
      </ul>
    </section>
  );
}
