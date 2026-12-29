import { parse, CsvError } from 'csv-parse/sync';
import {
  addDays,
  congregationLabel,
  daysBetween,
  isLocalDate,
  LABELS,
  OCCASIONS,
  SLOT_KINDS,
  UK_ZONE,
} from '@mosque/domain';
import type { DayInput, Occasion, SlotInput, SlotKind, TimeInput } from '@mosque/domain';

export interface RowError {
  line: number;
  message: string;
}
export interface TimetableFile {
  days: { line: number; day: DayInput }[];
  rowErrors: RowError[];
  /** Dates between the first and last row that have no row. */
  missingDates: string[];
}

export const MAX_DAYS = 400;
const NOT_HELD = 'not held';
/** The same limits as the form, so a file is refused where the form would be. */
const LONGEST = { hijriLabel: 60, venue: 80 } as const;
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)([+-]\d{2}:\d{2})?$/;

type Field = 'adhan' | 'khutbah' | 'congregation' | 'venue';
type Column =
  'date' | 'sunrise' | 'occasion' | 'hijri_label' | { kind: SlotKind; seq: number; field: Field };

/** `fajr_adhan`, `jumuah_2_khutbah`, `eid_1_start`. Eid and Taraweeh start; the rest have an iqamah. */
function readColumn(name: string): Column | { problem: string } {
  const key = name.toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'date' || key === 'sunrise' || key === 'occasion' || key === 'hijri_label')
    return key;
  const match = /^([a-z]+)(?:_([1-9]))?_(adhan|khutbah|iqamah|start|venue)$/.exec(key);
  const kind = SLOT_KINDS.find((k) => k === match?.[1]);
  if (!match || !kind)
    return { problem: `The column "${name}" is not known. Check its spelling or remove it.` };
  const label = congregationLabel(kind);
  if (
    (match[3] === 'iqamah' && label !== 'iqamah') ||
    (match[3] === 'start' && label !== 'prayer_start')
  )
    return {
      problem: `Use "${kind}_${label === 'iqamah' ? 'iqamah' : 'start'}" instead of "${name}".`,
    };
  const field =
    match[3] === 'iqamah' || match[3] === 'start' ? 'congregation' : (match[3] as Field);
  return { kind, seq: Number(match[2] ?? 1), field };
}

function readTime(value: string): TimeInput | null {
  const match = TIME.exec(value);
  if (!match?.[1]) return null;
  const time = `${match[1].padStart(2, '0')}:${match[2]}`;
  return match[3] ? { time, offset: match[3] } : { time };
}

/** Read a timetable file. Blank cells stay blank and problems name their line; no time is filled in. */
export function readTimetable(csv: string): TimetableFile {
  const failed = (message: string, line = 1): TimetableFile => ({
    days: [],
    missingDates: [],
    rowErrors: [{ line, message }],
  });
  let rows: { record: string[]; line: number }[];
  try {
    const parsed = parse(csv, {
      bom: true,
      info: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 10_000,
    }) as unknown as { record: string[]; info: { bytes: number } }[];
    const starts = startLines(
      csv,
      parsed.map((r) => r.info.bytes),
    );
    rows = parsed.map(({ record }, i) => ({ record, line: starts[i] ?? 1 }));
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    const line = typeof error.lines === 'number' ? error.lines : 1;
    return failed(
      'This line could not be read. Look for a quotation mark that is opened and not closed.',
      line,
    );
  }
  const [header, ...body] = rows;
  if (!header || body.length === 0)
    return failed('The file has no days. It needs a heading line and one line for each day.');
  if (body.length > MAX_DAYS)
    return failed(
      `The file has ${body.length} days. Import at most ${MAX_DAYS} at a time.`,
      header.line,
    );

  const columns = header.record.map(readColumn);
  const problems = columns.flatMap((c) =>
    typeof c === 'object' && 'problem' in c ? [c.problem] : [],
  );
  const names = header.record.map((n) => JSON.stringify(readColumn(n)));
  names.forEach((n, i) => {
    if (names.indexOf(n) !== i) problems.push(`The column "${header.record[i]}" appears twice.`);
  });
  if (!columns.includes('date'))
    problems.push('The file needs a "date" column with dates such as 2027-07-09.');
  if (problems.length)
    return {
      days: [],
      missingDates: [],
      rowErrors: problems.map((message) => ({ line: header.line, message })),
    };

  const rowErrors: RowError[] = [];
  const days: TimetableFile['days'] = [];
  const lineOf = new Map<string, number>();
  for (const { record, line } of body) {
    if (record.length !== columns.length) {
      rowErrors.push({
        line,
        message: `This line could not be read. It has ${record.length} cells and the heading has ${columns.length}.`,
      });
      continue;
    }
    const errors: string[] = [];
    const day = readRow(columns as Column[], record, errors);
    const earlier = lineOf.get(day.date);
    if (!isLocalDate(day.date)) errors.push(`"${day.date}" is not a real date such as 2027-07-09.`);
    else if (earlier !== undefined) errors.push(`${day.date} is already on line ${earlier}.`);
    else lineOf.set(day.date, line);
    if (errors.length) rowErrors.push(...errors.map((message) => ({ line, message })));
    else days.push({ line, day });
  }
  return { days, rowErrors, missingDates: gaps([...lineOf.keys()]) };
}

function readRow(columns: Column[], cells: string[], errors: string[]): DayInput {
  const day: DayInput = { date: '', zone: UK_ZONE, slots: [] };
  const slots = new Map<string, SlotInput>();
  columns.forEach((column, i) => {
    const value = cells[i] ?? '';
    if (value === '') return;
    if (column === 'date') day.date = value;
    else if (column === 'hijri_label') {
      if (value.length > LONGEST.hijriLabel)
        errors.push(`The Hijri label is longer than ${LONGEST.hijriLabel} characters. Shorten it.`);
      day.hijriLabel = value;
    } else if (column === 'occasion') {
      const found = OCCASIONS.find((o) => o === value.toLowerCase().replace(/[\s-]+/g, '_'));
      if (found) day.occasion = found satisfies Occasion;
      else
        errors.push(
          `"${value}" is not a known occasion. Use ${OCCASIONS.join(', ')} or leave it blank.`,
        );
    } else if (column === 'sunrise') {
      const time = readTime(value);
      if (time) day.sunrise = time;
      else errors.push(`Sunrise: "${value}" is not a 24-hour time such as 04:50.`);
    } else {
      const id = `${column.kind}.${column.seq}`;
      const slot = slots.get(id) ?? { kind: column.kind, seq: column.seq };
      slots.set(id, slot);
      if (column.field === 'venue') {
        if (value.length > LONGEST.venue)
          errors.push(
            `${LABELS[column.kind]} venue is longer than ${LONGEST.venue} characters. Shorten it.`,
          );
        slot.venue = value;
      } else if (value.toLowerCase() === NOT_HELD) slot.notHeld = true;
      else {
        const time = readTime(value);
        if (time) slot[column.field] = time;
        else
          errors.push(
            `${LABELS[column.kind]} ${column.field}: "${value}" is not a 24-hour time such as 13:15.`,
          );
      }
    }
  });
  day.slots = [...slots.values()];
  for (const s of day.slots)
    if (s.venue && !s.notHeld && !s.adhan && !s.khutbah && !s.congregation)
      errors.push(
        `${LABELS[s.kind]} session ${s.seq} has a venue but no times. Add a time, write "not held" or clear the venue.`,
      );
  return day;
}

/** The line each record starts on, as an editor counts it. A quoted cell can hold line breaks. */
function startLines(csv: string, ends: number[]): number[] {
  const bytes = Buffer.from(csv);
  const breaks = (text: string) => text.match(/\r\n|\n|\r/g)?.length ?? 0;
  let from = 0;
  let line = 1;
  return ends.map((end) => {
    const text = bytes.subarray(from, end).toString();
    // What comes before the record: the end of the last line, and any blank lines.
    const start = line + breaks(/^[\uFEFF\s]*/.exec(text)?.[0] ?? '');
    line += breaks(text);
    from = end;
    return start;
  });
}

function gaps(dates: string[]): string[] {
  const sorted = [...dates].sort();
  const out: string[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const from = sorted[i - 1] ?? '';
    const missing = daysBetween(from, sorted[i] ?? from) - 1;
    if (missing > MAX_DAYS) return out;
    for (let d = 1; d <= missing; d++) out.push(addDays(from, d));
  }
  return out;
}
