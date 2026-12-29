import { describe, expect, it } from 'vitest';
import { checkDay } from '@mosque/domain';
import { fridayInput, mustResolve } from '@mosque/domain/testing';
import { MAX_DAYS, readTimetable } from '../src/worship/csv.js';

const HEAD =
  'date,sunrise,fajr_adhan,fajr_iqamah,dhuhr_adhan,dhuhr_iqamah,asr_adhan,asr_iqamah,maghrib_adhan,maghrib_iqamah,isha_adhan,isha_iqamah';
const row = (date: string) =>
  `${date},04:52,03:12,04:00,13:12,13:30,17:30,18:30,21:30,21:35,22:45,23:00`;
const messages = (csv: string) =>
  readTimetable(csv).rowErrors.map((e) => `${e.line}: ${e.message}`);

describe('timetable file', () => {
  it('reads the Friday example exactly as it would be typed in', () => {
    const head =
      'date,sunrise,fajr_adhan,fajr_iqamah,dhuhr_iqamah,jumuah_1_khutbah,jumuah_1_iqamah,jumuah_1_venue,jumuah_2_khutbah,jumuah_2_iqamah,jumuah_2_venue,asr_adhan,asr_iqamah,maghrib_adhan,maghrib_iqamah,isha_adhan,isha_iqamah';
    const csv = `\uFEFF${head}\r\n2027-07-09,4:50,3:10,4:00,Not held,13:15,13:30,Main hall,14:15,14:30,Main hall,17:30,18:30,21:30,21:35,22:45,23:00\r\n`;
    const { days, rowErrors } = readTimetable(csv);
    expect(rowErrors).toEqual([]);
    expect(checkDay(days[0]!.day).day).toEqual(mustResolve(fridayInput()));
  });
  it('leaves a blank iqamah blank', () => {
    const { days } = readTimetable(
      `${HEAD}\n${row('2027-07-10').replace('13:12,13:30', '13:12,')}`,
    );
    const dhuhr = days[0]!.day.slots.find((s) => s.kind === 'dhuhr');
    expect(dhuhr).toEqual({ kind: 'dhuhr', seq: 1, adhan: { time: '13:12' } });
    expect(checkDay(days[0]!.day).issues.map((i) => i.code)).toEqual(['congregation_not_supplied']);
  });
  it('names the line of every problem and keeps reading', () => {
    expect(
      messages(
        [
          HEAD,
          row('2027-07-10'),
          row('2027-07-10'),
          row('2027-02-30'),
          row('2027-07-12').replace('13:30', '1.30pm'),
        ].join('\n'),
      ),
    ).toEqual([
      '3: 2027-07-10 is already on line 2.',
      '4: "2027-02-30" is not a real date such as 2027-07-09.',
      '5: Dhuhr congregation: "1.30pm" is not a 24-hour time such as 13:15.',
    ]);
  });
  it('reports missing dates, even across a month end', () => {
    expect(
      readTimetable([HEAD, row('2027-08-02'), row('2027-07-30')].join('\n')).missingDates,
    ).toEqual(['2027-07-31', '2027-08-01']);
  });
  it.each([
    ['', 'The file has no days.'],
    [HEAD, 'The file has no days.'],
    [`${HEAD}\n${row('2027-07-10')},extra`, 'could not be read'],
    [`day,fajr_iqamah\n2027-07-10,04:00`, 'The column "day" is not known'],
    [`date,fajr_iqama\n2027-07-10,04:00`, 'The column "fajr_iqama" is not known'],
    [`date,eid_1_iqamah\n2027-07-10,08:00`, 'Use "eid_start"'],
    [`date,isha_start\n2027-07-10,23:00`, 'Use "isha_iqamah"'],
    [`date,jumuah_iqamah,jumuah_1_iqamah\n2027-07-09,13:00,14:00`, 'appears twice'],
    [`date,occasion\n2027-07-09,ramadhan`, 'not a known occasion'],
    ['date\n"unclosed', 'could not be read'],
  ])('refuses %j', (csv, message) => {
    const file = readTimetable(csv);
    expect(file.rowErrors.map((e) => e.message).join(' ')).toContain(message);
    expect(file.days).toEqual([]);
  });
  it('takes a label and a venue up to the length of the form, and refuses one more', () => {
    const file = (label: number, venue: number) =>
      `${HEAD},hijri_label,dhuhr_venue\n${row('2027-07-10')},${'a'.repeat(label)},${'b'.repeat(venue)}`;
    expect(messages(file(60, 80))).toEqual([]);
    expect(messages(file(61, 81))).toEqual([
      '2: The Hijri label is longer than 60 characters. Shorten it.',
      '2: Dhuhr venue is longer than 80 characters. Shorten it.',
    ]);
  });
  it('asks about a venue that has no times, unless the service is not held', () => {
    const file = (iqamah: string) =>
      `${HEAD},jumuah_1_iqamah,jumuah_2_iqamah,jumuah_2_venue\n${row('2027-07-09')},13:30,${iqamah},Annexe`;
    expect(messages(file(''))).toEqual([
      '2: Jumu’ah session 2 has a venue but no times. Add a time, write "not held" or clear the venue.',
    ]);
    expect(messages(file('not held'))).toEqual([]);
  });
  it('refuses more days than one import allows', () => {
    const rows = Array.from({ length: MAX_DAYS + 1 }, () => row('2027-07-10'));
    expect(messages([HEAD, ...rows].join('\n'))[0]).toContain('at most 400');
  });
  it('holds both clock changes for a decision instead of choosing', () => {
    const at = (date: string, fajr: string) =>
      checkDay(
        readTimetable(`${HEAD}\n${row(date).replace('03:12,04:00', `${fajr},04:30`)}`).days[0]!.day,
      ).issues;
    expect(at('2027-03-28', '01:30')[0]).toMatchObject({
      code: 'time_does_not_exist',
      path: 'fajr.1.adhan',
    });
    expect(at('2027-10-31', '01:30')[0]).toMatchObject({
      code: 'offset_required',
      path: 'fajr.1.adhan',
    });
    expect(at('2027-10-31', '01:30+01:00').filter((i) => i.severity === 'error')).toEqual([]);
  });
});
