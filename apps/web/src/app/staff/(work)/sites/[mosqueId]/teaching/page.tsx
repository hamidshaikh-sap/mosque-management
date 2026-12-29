'use client';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Empty, Loaded, More, PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { lastDayText, myClassesQuery, termText, timesText } from '@/lib/staff-education';

export default function YourClasses() {
  const { mosqueId, base } = useSite();
  const classes = useInfiniteQuery(myClassesQuery(mosqueId));
  return (
    <>
      <PageHead title="Your classes">
        Only the classes that a safeguarding lead gave you, until the day they chose.
      </PageHead>
      <Loaded query={classes}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>No class is given to you now. Ask the safeguarding lead.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((c) => (
                  <li key={c.id} className="p-4 sm:px-5">
                    <h2 className="text-lg">
                      <Link href={`${base}/teaching/${c.id}`}>{c.name}</Link>
                    </h2>
                    <p className="text-quiet">
                      {timesText(c)}. {termText(c)}.
                    </p>
                    <p>Yours until {lastDayText(c.until)}</p>
                  </li>
                ))}
              </ul>
              <More query={classes} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
