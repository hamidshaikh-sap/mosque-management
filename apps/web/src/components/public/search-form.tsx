'use client';
import type { ReactNode } from 'react';
import { outwardCode } from '@mosque/domain';

/**
 * The search form. A full postcode points to a few homes, so it is cut to its district before it
 * leaves the device. Without scripts the server drops the rest instead.
 */
export function SearchForm({ children, className }: { children: ReactNode; className: string }) {
  return (
    <form
      method="get"
      action="/"
      role="search"
      className={className}
      onSubmit={(e) => {
        const field = e.currentTarget.elements.namedItem('q');
        if (field instanceof HTMLInputElement)
          field.value = outwardCode(field.value) ?? field.value;
      }}
    >
      {children}
    </form>
  );
}
