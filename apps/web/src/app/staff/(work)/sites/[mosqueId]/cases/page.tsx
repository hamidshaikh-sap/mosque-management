'use client';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Empty, Loaded, More, PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { callText, factsText, myCasesQuery } from '@/lib/staff-care';

export default function YourCases() {
  const { mosqueId, base } = useSite();
  const cases = useInfiniteQuery(myCasesQuery(mosqueId));
  return (
    <>
      <PageHead title="Your cases">
        People who asked for a call, and whom the care lead gave to you. While you have a case,
        nobody else can read your notes.
      </PageHead>
      <Loaded query={cases}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>You have no case now. The care lead tells you when there is one.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((c) => (
                  <li key={c.id} className="p-4 sm:px-5">
                    <h2 className="text-lg">
                      <Link href={`${base}/cases/${c.id}`}>{c.name}</Link>
                    </h2>
                    <p>
                      {callText(c)}
                      {c.late && <strong className="text-alert"> · Late</strong>}
                      {c.safeNow && <strong className="text-leaf"> · Safe to call now</strong>}
                    </p>
                    <p className="text-quiet">Safe times: {factsText(c)}</p>
                  </li>
                ))}
              </ul>
              <More query={cases} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
