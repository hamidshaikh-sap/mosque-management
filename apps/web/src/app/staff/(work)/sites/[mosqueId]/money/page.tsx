'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Empty, Loaded, Note, PageHead, Panel } from '@/components/staff/kit';
import { Money } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { moneyQuery } from '@/lib/staff-money';

const TO_CHECK = [
  ['charity', 'giving', 'Charity or account'],
  ['fund', 'giving', 'Funds'],
  ['campaign', 'giving', 'Campaigns'],
  ['entry', 'entries', 'Payments and entries'],
  ['claim', 'gift-aid', 'Gift Aid claims'],
  ['statement', 'bank', 'Bank statements'],
] as const;

export default function MoneyOverview() {
  const { mosqueId, base, services, may } = useSite();
  const query = useQuery(moneyQuery(mosqueId));
  const link = (path: string, name: string, n: number) => (
    <li key={name} className="flex flex-wrap justify-between gap-x-6 py-2">
      <Link href={`${base}/money/${path}`} className="flex min-h-11 items-center">
        {name}
      </Link>
      <span className="clock flex items-center font-semibold">{n}</span>
    </li>
  );
  return (
    <>
      <PageHead title="Money">
        Only what came through the website, and what you did with it. Your accounting system stays
        the official book.
      </PageHead>
      <Loaded query={query}>
        {(m) => {
          const waiting = TO_CHECK.filter(([what]) => m.toCheck[what] > 0);
          return (
            <>
              <div className="mb-6 grid gap-3 empty:hidden">
                {m.test && <Note>Test mode. No real money moves, and no card is charged.</Note>}
                {!services.includes('finance') && (
                  <Note>
                    Giving is switched off, so nobody can give now. Refunds, deposits and claims go
                    on here.
                  </Note>
                )}
                {m.charity && !m.charity.connected && (
                  <Note tone="alert">
                    The server has no key for the payment account of {m.charity.legalName}, so
                    nobody can give. Ask the person who runs the platform to add it.
                  </Note>
                )}
              </div>
              <div className="grid items-start gap-x-8 lg:grid-cols-[3fr_2fr]">
                <Panel title="What each fund holds">
                  {m.funds.length ? (
                    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Funds">
                      <table className="w-full border-collapse text-start">
                        <thead>
                          <tr className="border-b-2 border-leaf text-[0.9em] text-quiet">
                            <th scope="col" className="py-2 pe-3 text-start font-medium">
                              Fund
                            </th>
                            <th scope="col" className="py-2 pe-3 text-end font-medium">
                              At the bank
                            </th>
                            <th scope="col" className="py-2 text-end font-medium">
                              On its way
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {m.funds.map((f) => (
                            <tr key={f.id} className="border-b border-line">
                              <th scope="row" className="py-3 pe-3 text-start font-semibold">
                                {f.name}
                              </th>
                              <td className="py-3 pe-3 text-end">
                                <Money pence={f.bankPence} />
                              </td>
                              <td className="py-3 text-end">
                                <Money pence={f.providerPence} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="mt-3 text-[0.93em] text-quiet">
                        “On its way” is still with the payment company. You cannot spend it yet.
                      </p>
                    </div>
                  ) : (
                    <>
                      <Empty>No fund yet.</Empty>
                      <p className="mt-3">
                        {may('finance:prepare')
                          ? 'Start with the charity that receives the money, then its funds.'
                          : 'The treasurer enters the charity and its funds first.'}{' '}
                        <Link href={`${base}/money/giving`}>Go to Giving</Link>
                      </p>
                    </>
                  )}
                </Panel>
                <div>
                  <Panel title="Waiting for the reviewer">
                    {waiting.length ? (
                      <ul className="divide-y divide-line border-y border-line">
                        {waiting.map(([what, path, name]) => link(path, name, m.toCheck[what]))}
                      </ul>
                    ) : (
                      <Empty>Nothing waits.</Empty>
                    )}
                  </Panel>
                  <Panel title="Waiting for the treasurer">
                    {m.problems + m.openDeposits > 0 ? (
                      <ul className="divide-y divide-line border-y border-line">
                        {m.problems > 0 && link('bank', 'Messages to explain', m.problems)}
                        {m.openDeposits > 0 && link('bank', 'Open deposits', m.openDeposits)}
                      </ul>
                    ) : (
                      <Empty>Nothing waits.</Empty>
                    )}
                  </Panel>
                </div>
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
