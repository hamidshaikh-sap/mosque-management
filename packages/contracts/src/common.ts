import { LANGUAGES } from './languages.js';
import { z } from 'zod';
import { isLocalDate, SLOT_KINDS, OCCASIONS } from '@mosque/domain';

export const Id = z.uuid();
export const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isLocalDate, 'Use a real date such as 2027-07-09.')
  .meta({
    id: 'LocalDate',
    format: 'date',
    description: 'Civil date at the mosque (Europe/London).',
  });
export const Instant = z.iso.datetime({ offset: true });
export const Slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80);
export const Outward = z.string().regex(/^[A-Z]{1,2}\d[A-Z\d]?$/);
/** No control characters, text-direction overrides or broken characters. */
export const isPlainText = (v: string) =>
  v.isWellFormed() &&
  !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/.test(v);
/** Free text with hidden characters refused. */
export const text = (max: number, min = 1) =>
  z.string().trim().min(min).max(max).refine(isPlainText, 'Remove hidden characters.');

export const Phone = z
  .string()
  .trim()
  .max(20, 'Use digits and spaces, such as 01632 960001.')
  // At least seven digits. Brackets and dashes alone are no number.
  .regex(/^\+?(?:[ ()-]*\d){7,15}[ ()-]*$/, 'Use digits and spaces, such as 01632 960001.');
/** The mosque that something belongs to, for a page that lists several. */
export const Place = z.strictObject({ slug: Slug, name: z.string() }).nullable().meta({
  description: 'Null while the mosque is not listed.',
});

export { LANGUAGES };
export const Language = z.enum(LANGUAGES).meta({ id: 'Language' });

export const Confirmed = z.enum(['yes', 'no', 'unknown']).meta({
  id: 'Confirmed',
  description:
    '`unknown` means nobody has confirmed it. Show it as "not confirmed", never as "no".',
});

export const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    detail: z.string(),
    requestId: z.string(),
    issues: z
      .array(z.object({ path: z.string(), message: z.string(), code: z.string().optional() }))
      .optional(),
  })
  .meta({
    id: 'Problem',
    description: 'Error body (RFC 9457). `code` is stable; `detail` is safe to show.',
  });

export const TimeInput = z
  .strictObject({
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 13:15.'),
    offset: z
      .string()
      .regex(/^[+-]\d{2}:\d{2}$/)
      .optional()
      .meta({ description: 'Required only when the clocks go back and the time happens twice.' }),
  })
  .meta({ id: 'TimeInput' });

export const ResolvedTime = z
  .strictObject({ instant: Instant, local: z.string(), offset: z.string() })
  .meta({ id: 'ResolvedTime' });

export const SlotKind = z.enum(SLOT_KINDS).meta({ id: 'SlotKind' });
export const Occasion = z.enum(OCCASIONS).meta({ id: 'Occasion' });

export const SlotInput = z
  .strictObject({
    kind: SlotKind,
    seq: z.number().int().min(1).max(9),
    notHeld: z.boolean().optional(),
    adhan: TimeInput.optional(),
    khutbah: TimeInput.optional(),
    congregation: TimeInput.optional().meta({
      description:
        'Iqamah for daily prayers and Jumu’ah; the start of the prayer for Eid and Taraweeh. Leave out if not confirmed.',
    }),
    venue: text(80).optional(),
    priorServiceDate: LocalDate.optional(),
  })
  .meta({ id: 'SlotInput' });

export const DayInput = z
  .strictObject({
    date: LocalDate,
    zone: z.literal('Europe/London'),
    sunrise: TimeInput.optional(),
    occasion: Occasion.optional(),
    hijriLabel: text(60)
      .optional()
      .meta({ description: 'Entered and confirmed by the mosque. Never calculated.' }),
    slots: z.array(SlotInput).min(1).max(40),
  })
  .meta({ id: 'DayInput' });

export const ResolvedSlot = z
  .strictObject({
    kind: SlotKind,
    seq: z.number().int(),
    notHeld: z.boolean(),
    adhan: ResolvedTime.nullable(),
    khutbah: ResolvedTime.nullable(),
    congregation: ResolvedTime.nullable(),
    congregationLabel: z.enum(['iqamah', 'prayer_start']),
    venue: z.string().nullable(),
    priorServiceDate: LocalDate.nullable(),
  })
  .meta({ id: 'ResolvedSlot' });

export const ResolvedDay = z
  .strictObject({
    date: LocalDate,
    zone: z.string(),
    sunrise: ResolvedTime.nullable(),
    occasion: Occasion.nullable(),
    hijriLabel: z.string().nullable(),
    slots: z.array(ResolvedSlot),
  })
  .meta({ id: 'ResolvedDay' });

export const Ok = z.strictObject({ ok: z.literal(true) }).meta({ id: 'Ok' });
