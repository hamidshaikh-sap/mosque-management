import { EventInput } from '@mosque/contracts';
import { describe, expect, it } from 'vitest';
import { emptyEvent, eventForm, eventInput, plannedDates } from '@/lib/event-form';
import type { Shape } from '@/lib/staff-api';
import { dropBlank } from '@/lib/staff-form';

const weekly = {
  ...emptyEvent,
  words: { ...emptyEvent.words, en: { title: 'Example class', about: 'Invented.' } },
  venue: 'Hall',
  access: 'Step-free.',
  startDate: '2027-10-17',
  time: '1800',
  weekly: true,
  weeklyUntil: '2027-11-07',
  except: ['2027-10-31'],
  books: true,
  booking: { capacity: '30', maxSeats: '4', offerMinutes: '120' },
};
const send = (form: typeof emptyEvent) => EventInput.safeParse(dropBlank(eventInput(form)));

describe('the event form', () => {
  it('sends what was typed and opens again as it was', () => {
    const sent = send(weekly);
    expect(sent.data).toMatchObject({
      time: { time: '18:00' },
      weeklyUntil: '2027-11-07',
      except: ['2027-10-31'],
      booking: { capacity: 30, maxSeats: 4, offerMinutes: 120 },
    });
    expect(sent.data?.words).toEqual({ en: { title: 'Example class', about: 'Invented.' } });
    if (sent.data)
      expect(eventForm(sent.data as Shape<'EventInput'>)).toEqual({ ...weekly, time: '18:00' });
  });
  it('lists every date, and forgets a left-out date that is no longer one of them', () => {
    expect(plannedDates(weekly)).toEqual(['2027-10-17', '2027-10-24', '2027-10-31', '2027-11-07']);
    expect(send({ ...weekly, startDate: '2027-10-18' }).data?.except).toEqual([]);
    expect(plannedDates({ ...weekly, weeklyUntil: '' })).toEqual([]);
    expect(plannedDates({ ...weekly, startDate: '2027-02-30' })).toEqual([]);
  });
  it('names the boxes that are missing', () => {
    const paths = (form: typeof emptyEvent) =>
      send(form).error?.issues.map((i) => i.path.join('.'));
    expect(paths({ ...weekly, weeklyUntil: '' })).toEqual(['weeklyUntil']);
    expect(paths({ ...weekly, booking: { ...weekly.booking, capacity: '' } })).toEqual([
      'booking.capacity',
    ]);
    expect(
      paths({ ...weekly, words: { ...weekly.words, ur: { title: 'x', about: ' ' } } }),
    ).toEqual(['words.ur.about']);
    // One event, nobody books: the boxes for the rest do not matter.
    expect(send({ ...weekly, weekly: false, books: false, weeklyUntil: 'x' }).data).toMatchObject({
      weeklyUntil: null,
      except: [],
      booking: null,
    });
  });
});
