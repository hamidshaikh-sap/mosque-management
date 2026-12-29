import type { ReactNode } from 'react';
import { MoneyMode, MoneyNav } from '@/components/staff/money';

export default function MoneyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MoneyNav />
      <MoneyMode />
      {children}
    </>
  );
}
