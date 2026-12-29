/**
 * What the office can be asked for. A funeral is not in this list on purpose: nobody fills in a
 * form for that, they call the urgent number.
 */
export const APPOINTMENT_KINDS = ['nikah', 'imam', 'visit'] as const;
export type AppointmentKind = (typeof APPOINTMENT_KINDS)[number];

/** Fewer people than this could be recognised, so a report does not give the number. */
export const SMALLEST_GROUP = 10;

/**
 * Totals that are safe to share. A small group becomes null, which reads as "fewer than 10". If
 * one group is hidden there is no total either, because subtracting the others would reveal it.
 */
export function shareable<K extends string>(
  groups: Readonly<Record<K, number>>,
): { groups: Record<K, number | null>; total: number | null } {
  const entries = Object.entries<number>(groups);
  for (const [name, n] of entries)
    if (!Number.isInteger(n) || n < 0) throw new Error(`The total for ${name} is not a count.`);
  const small = (n: number) => n > 0 && n < SMALLEST_GROUP;
  return {
    groups: Object.fromEntries(entries.map(([k, n]) => [k, small(n) ? null : n])) as Record<
      K,
      number | null
    >,
    total: entries.some(([, n]) => small(n)) ? null : entries.reduce((sum, [, n]) => sum + n, 0),
  };
}
