'use client';
import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { chooseMessages, messagesQuery } from '@/lib/community';

/** Whether this person already gets messages about bookings from the mosque's operator. */
export const hears = (
  messages:
    | {
        items: { topic: string; wanted: boolean; orgId: string }[];
        operator: { orgId: string } | null;
      }
    | undefined,
) =>
  messages?.items.some(
    (m) => m.topic === 'bookings' && m.wanted && m.orgId === messages.operator?.orgId,
  ) ?? false;

/** Offers email while somebody books a place or a time. */
export function useMailChoice(slug: string) {
  const t = useTranslations('booking');
  const id = useId();
  const messages = useQuery(messagesQuery(slug));
  const [wanted, setWanted] = useState(false);
  const operator = messages.data?.operator;
  return {
    /** Call this first, so that a booking never exists without the messages asked for with it. */
    save: async () => {
      if (wanted && operator)
        await chooseMessages({
          orgId: operator.orgId,
          topic: 'bookings',
          channel: 'email',
          wanted: true,
        });
    },
    field: operator && !hears(messages.data) && (
      <div className="mt-4 flex min-h-11 items-start gap-3">
        <input
          id={`${id}-mail`}
          type="checkbox"
          checked={wanted}
          onChange={(e) => setWanted(e.target.checked)}
          aria-describedby={`${id}-mail-help`}
          className="mt-1 size-5 shrink-0 accent-leaf"
        />
        <div>
          <label htmlFor={`${id}-mail`}>{t('mail', { name: operator.name })}</label>
          <p id={`${id}-mail-help`} className="text-sm text-quiet">
            {t('mailHelp')}
          </p>
        </div>
      </div>
    ),
  };
}
