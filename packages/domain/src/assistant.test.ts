import { describe, expect, it } from 'vitest';
import { plainWords, understand, wordingHolds } from './assistant.js';

describe('understanding a question', () => {
  it.each([
    ['When is the next prayer?', 'next_prayer'],
    ['what time is isha jamaat tonight', 'next_prayer'],
    ['Ṣalāh times please', 'next_prayer'],
    ['What time is Jumuah?', 'friday'],
    ['khutbah language', 'friday'],
    ['When is Eid?', 'occasion'],
    ['has the moon been seen', 'occasion'],
    ['Is there a food bank?', 'food'],
    ['I want to donate', 'giving'],
    ['Can I book an appointment with the imam?', 'appointments'],
    ['Do you have Quran classes for children?', 'classes'],
    ['How can I volunteer?', 'volunteer'],
    ["What's on this week?", 'events'],
    ['any announcements', 'notices'],
    ['Is there parking?', 'visit'],
    ['Is there a space for women?', 'visit'],
    ['phone number', 'contact'],
    ['I need help with something private', 'help'],
    ['نماز کا وقت', 'next_prayer'],
    ['موعد صلاة الجمعة', 'friday'],
    ['নামাজের সময়', 'next_prayer'],
    ['খাবার বিতরণ', 'food'],
  ])('reads "%s" as %s', (question, topic) => {
    expect(understand(question)).toBe(topic);
  });

  it('catches a question about a ruling before the subject it mentions', () => {
    expect(understand('Is it halal to pray at work?')).toBe('ruling');
    expect(understand('How much zakat do I owe?')).toBe('ruling');
    expect(understand('هل الصلاة هنا جائز')).toBe('ruling');
  });

  it('sends danger to the emergency numbers before anything else', () => {
    expect(understand('I am in danger and need help at the mosque')).toBe('urgent');
  });

  it('matches whole Latin words only', () => {
    // "park" sits inside "sparkle", "asr" inside "pasrty"; neither is meant.
    expect(understand('sparkle')).toBeNull();
    expect(understand('class')).toBe('classes');
    expect(understand('classical music')).toBeNull();
  });

  it('knows nothing from an empty, spaced or unrelated question', () => {
    expect(understand('')).toBeNull();
    expect(understand('   ')).toBeNull();
    expect(understand('tell me a joke')).toBeNull();
  });

  it('folds case, marks and curly quotes', () => {
    expect(plainWords('  WHAT’S   On  ')).toBe("what's on");
    expect(plainWords('Ṣalāh')).toBe('salah');
  });
});

describe('reviewing wording before it is shown', () => {
  const facts = ['Asr iqamah 17:15 on 2027-07-09', 'Food parcels from 10:00 to 12:00'];

  it('keeps wording whose numbers all come from the facts', () => {
    expect(wordingHolds('Asr is prayed together at 17:15 today.', facts)).toBe(true);
    expect(wordingHolds('Parcels are given out from 10:00 until 12:00.', facts)).toBe(true);
    expect(wordingHolds('No numbers here at all.', facts)).toBe(true);
  });

  it('throws away wording that adds a time or a number', () => {
    expect(wordingHolds('Asr is at 17:20.', facts)).toBe(false);
    expect(wordingHolds('Maghrib is at 21:31.', facts)).toBe(false);
    expect(wordingHolds('About 300 people come.', facts)).toBe(false);
  });

  it('reads Arabic-Indic and Bengali digits as numbers', () => {
    expect(wordingHolds('العصر ١٧:١٥', facts)).toBe(true);
    expect(wordingHolds('العصر ١٧:٢٠', facts)).toBe(false);
    expect(wordingHolds('আসর ১৭:২০', facts)).toBe(false);
  });

  it('throws away links, email addresses, hidden characters and empty wording', () => {
    expect(wordingHolds('See https://example.org', facts)).toBe(false);
    expect(wordingHolds('Write to imam@example.org', facts)).toBe(false);
    expect(wordingHolds('Asr \u202e at 17:15', facts)).toBe(false);
    expect(wordingHolds('   ', facts)).toBe(false);
    expect(wordingHolds('a'.repeat(1001), facts)).toBe(false);
  });
});
