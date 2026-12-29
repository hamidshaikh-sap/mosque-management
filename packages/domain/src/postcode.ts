const OUTWARD = /^(?:[A-Z]{1,2}\d[A-Z\d]?|GIR)$/;
const FULL = /^([A-Z]{1,2}\d[A-Z\d]?|GIR)(\d[A-Z]{2})$/;

/**
 * Reduce whatever a visitor types to a postcode district such as LS6.
 * The last part of a full postcode is dropped before it is used or logged.
 */
export function outwardCode(input: string): string | null {
  const text = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const full = FULL.exec(text);
  if (full?.[1]) return full[1];
  return OUTWARD.test(text) ? text : null;
}
