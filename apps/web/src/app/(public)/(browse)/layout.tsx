import type { ReactNode } from 'react';
import { Chrome } from '@/components/public/chrome';

export default function BrowseLayout({ children }: { children: ReactNode }) {
  return <Chrome>{children}</Chrome>;
}
