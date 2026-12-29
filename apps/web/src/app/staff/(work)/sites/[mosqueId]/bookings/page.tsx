'use client';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Empty, Loaded, More, PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { datesQuery } from '@/lib/staff-queries';
import { momentText } from '@/lib/staff-time';

export default function Bookings() {
  const site = useSite();
  const dates = useInfiniteQuery(datesQuery(site.mosqueId));
  return (
    <>
      <PageHead title="Bookings">
        Choose a date to see who is coming, or to book for someone who asks at the counter or on the
        phone.
      </PageHead>
      <Loaded query={dates}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items).filter((d) => d.booking);
          if (!items.length)
            return <Empty>No coming event needs a booking. Prepare one under Events.</Empty>;
          return (
            <>
              <ul className="border-t border-line">
                {items.map((d) => (
                  <li
                    key={d.id}
                    className="flex flex-wrap items-baseline gap-x-4 border-b border-line py-3"
                  >
                    <Link className="font-semibold" href={`${site.base}/bookings/${d.id}`}>
                      {d.title}, {momentText(d.startsAt)}
                    </Link>
                    <span className="text-quiet">
                      {d.cancelled ? 'Cancelled' : placesText(d.booking)}
                    </span>
                  </li>
                ))}
              </ul>
              <More query={dates} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
const placesText = (b: { capacity: number; left: number; waiting: number } | null) =>
  b && (b.waiting ? `Full, ${b.waiting} waiting` : `${b.left} of ${b.capacity} places left`);
