import type { ReactNode } from 'react';
import { MoneyNav } from '@/components/staff/money';

export default function MoneyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MoneyNav />
      {children}
    </>
  );
}
