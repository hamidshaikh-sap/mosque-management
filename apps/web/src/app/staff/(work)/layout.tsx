import type { ReactNode } from 'react';
import { Workspace } from '@/components/staff/shell';

export default function WorkLayout({ children }: { children: ReactNode }) {
  return <Workspace>{children}</Workspace>;
}
