/**
 * The assistant on a mosque's public pages. It follows the Mizan Mind loop
 * (https://github.com/CodeWithJuber/mizan-mind): aim, understand, verify, weigh, decide, act,
 * tell and review. This file holds the two steps that need no database: understanding what was
 * asked, and reviewing wording before anybody reads it. Everything said comes from what the
 * mosque published. Nothing here works out a time, a date or a ruling.
 */

/** What a question can be about, in the order they are tried. The first match wins. */
export const ASSISTANT_TOPICS = [
  // Never answered. The person is sent to somebody qualified at the mosque.
  'ruling',
  // Danger comes before everything that is not a ruling.
  'urgent',
  'occasion',
  'friday',
  'next_prayer',
  'food',
  'giving',
  'appointments',
  'classes',
  'volunteer',
  'events',
  'notices',
  'visit',
  'contact',
  'help',
] as const;
export type AssistantTopic = (typeof ASSISTANT_TOPICS)[number];

/** The longest question the assistant reads. Longer ones are refused, not cut. */
export const LONGEST_QUESTION = 300;

/**
 * Words that point to each topic, in every language the site offers. Latin words must stand on
 * their own; words in other scripts may sit inside a longer word, because those languages join
 * particles to the word they belong to.
 */
const WORDS: Record<AssistantTopic, readonly string[]> = {
  ruling: [
    'halal',
    'haram',
    'fatwa',
    'ruling',
    'permissible',
    'permitted',
    'allowed to',
    'is it sin',
    'is it a sin',
    'makruh',
    'sunnah to',
    'fard',
    'wajib',
    'nisab',
    'how much zakat',
    'zakat on',
    'divorce',
    'talaq',
    'inheritance',
    'حلال',
    'حرام',
    'فتوى',
    'فتوی',
    'جائز',
    'طلاق',
    'হালাল',
    'হারাম',
    'ফতোয়া',
    'জায়েজ',
    'তালাক',
  ],
  urgent: [
    'emergency',
    'unsafe',
    'in danger',
    'abuse',
    'abused',
    'suicide',
    'kill myself',
    'hurt myself',
    'being hurt',
    'violence',
    'طوارئ',
    'خطر',
    'ایمرجنسی',
    'خطرے',
    'জরুরি',
    'বিপদ',
  ],
  occasion: [
    'eid',
    'moon',
    'moonsighting',
    'ramadan start',
    'start of ramadan',
    'hijri',
    'islamic date',
    'عيد',
    'عید',
    'هلال',
    'چاند',
    'ঈদ',
    'চাঁদ',
  ],
  friday: [
    'jumuah',
    'jummah',
    'jumah',
    'jumma',
    'friday',
    'khutbah',
    'khutba',
    'جمعة',
    'جمعہ',
    'خطبة',
    'خطبہ',
    'জুমা',
    'জুম্মা',
    'খুতবা',
  ],
  next_prayer: [
    'prayer',
    'prayers',
    'pray',
    'salah',
    'salat',
    'namaz',
    'iqamah',
    'iqama',
    'jamaat',
    'jamat',
    'congregation',
    'adhan',
    'azan',
    'fajr',
    'dhuhr',
    'zuhr',
    'asr',
    'maghrib',
    'isha',
    'taraweeh',
    'tarawih',
    'timetable',
    'صلاة',
    'الصلاة',
    'نماز',
    'جماعت',
    'إقامة',
    'اذان',
    'أذان',
    'নামাজ',
    'নামায',
    'জামাত',
    'আজান',
  ],
  food: [
    'food',
    'food bank',
    'foodbank',
    'parcel',
    'parcels',
    'meal',
    'meals',
    'hungry',
    'groceries',
    'pantry',
    'طعام',
    'غذاء',
    'كھانا',
    'کھانا',
    'راشن',
    'খাবার',
    'খাদ্য',
  ],
  giving: [
    'donate',
    'donation',
    'donations',
    'give money',
    'giving',
    'gift aid',
    'zakat',
    'sadaqah',
    'sadaqa',
    'charity',
    'campaign',
    'appeal',
    'fundraising',
    'تبرع',
    'صدقة',
    'زكاة',
    'عطیہ',
    'صدقہ',
    'زکوٰۃ',
    'زکات',
    'দান',
    'সদকা',
    'যাকাত',
  ],
  appointments: [
    'appointment',
    'appointments',
    'meeting with',
    'meet the imam',
    'see the imam',
    'speak to the imam',
    'book a meeting',
    'nikah',
    'موعد',
    'ملاقات',
    'অ্যাপয়েন্টমেন্ট',
    'সাক্ষাৎ',
  ],
  classes: [
    'class',
    'classes',
    'course',
    'courses',
    'quran lesson',
    'quran class',
    'arabic',
    'madrasa',
    'madrassa',
    'maktab',
    'weekend school',
    'hifz',
    'درس',
    'دروس',
    'مدرسہ',
    'مدرسة',
    'ক্লাস',
    'মাদ্রাসা',
  ],
  volunteer: [
    'volunteer',
    'volunteering',
    'help out',
    'shift',
    'shifts',
    'تطوع',
    'رضاکار',
    'স্বেচ্ছাসেবক',
  ],
  events: [
    'event',
    'events',
    'lecture',
    'talk',
    'talks',
    'seminar',
    'iftar',
    'gathering',
    'programme',
    'program',
    "what's on",
    'whats on',
    'فعالية',
    'محاضرة',
    'إفطار',
    'تقریب',
    'افطار',
    'অনুষ্ঠান',
    'ইফতার',
  ],
  notices: [
    'notice',
    'notices',
    'announcement',
    'announcements',
    'news',
    'إعلان',
    'اعلان',
    'নোটিশ',
    'ঘোষণা',
  ],
  visit: [
    'visit',
    'visiting',
    'parking',
    'park',
    'wheelchair',
    'step-free',
    'step free',
    'accessible',
    'wudu',
    'women',
    "women's",
    'sisters',
    'dress',
    'directions',
    'address',
    'where is',
    'زيارة',
    'وضوء',
    'وضو',
    'خواتین',
    'ভিজিট',
    'অজু',
    'মহিলা',
  ],
  contact: [
    'contact',
    'phone',
    'telephone',
    'call',
    'number',
    'email',
    'speak to',
    'talk to someone',
    'imam',
    'هاتف',
    'اتصال',
    'رابطہ',
    'فون',
    'যোগাযোগ',
    'ফোন',
  ],
  help: [
    'private help',
    'need help',
    'support',
    'struggling',
    'advice',
    'counselling',
    'counseling',
    'someone to talk',
    'مساعدة',
    'مدد',
    'সাহায্য',
  ],
};

/** Lower case, one kind of each letter, and no marks, so "Ṣalāh" and "salah" match. */
export function plainWords(question: string): string {
  return question
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const LATIN = /^[a-z0-9' -]+$/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = Object.fromEntries(
  ASSISTANT_TOPICS.map((topic) => [
    topic,
    WORDS[topic].map((w) =>
      LATIN.test(w) ? new RegExp(`(?:^|[^a-z0-9])${escape(w)}(?:$|[^a-z0-9])`) : w,
    ),
  ]),
) as Record<AssistantTopic, (RegExp | string)[]>;

/**
 * Step 2, understand. The first topic whose words appear, or null when none do. A question about
 * a ruling is caught before anything else, so that "is it halal to pray here?" is never answered
 * as a question about prayer times.
 */
export function understand(question: string): AssistantTopic | null {
  const text = plainWords(question);
  if (!text) return null;
  for (const topic of ASSISTANT_TOPICS) {
    if (PATTERNS[topic].some((p) => (typeof p === 'string' ? text.includes(p) : p.test(text))))
      return topic;
  }
  return null;
}

/** Topics that are never answered from data. The person is sent to a person. */
export const HANDED_OVER: ReadonlySet<AssistantTopic> = new Set(['ruling', 'urgent']);

/**
 * Step 7, review. Wording from a language model may be shown only when every number in it,
 * every time included, already appears in the facts it was given. It may not carry a link, an
 * address the facts did not hold, or hidden characters. Anything else is thrown away and the
 * page says the facts in its own words.
 */
export function wordingHolds(wording: string, facts: readonly string[]): boolean {
  if (!wording.trim() || wording.length > 1000) return false;
  if (!wording.isWellFormed()) return false;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/.test(wording))
    return false;
  if (/https?:\/\/|www\.|[\w.+-]+@[\w-]+\.\w/i.test(wording)) return false;
  const known = new Set(facts.flatMap(numbersIn));
  return numbersIn(wording).every((n) => known.has(n));
}

/** Each run of digits, with the digits of other scripts read as 0 to 9. */
function numbersIn(text: string): string[] {
  const western = text.replace(/[\u0660-\u0669\u06F0-\u06F9\u09E6-\u09EF]/g, (d) => {
    const code = d.charCodeAt(0);
    const zero = code >= 0x09e6 ? 0x09e6 : code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - zero);
  });
  return [...western.matchAll(/\d+/g)].map((m) => String(Number(m[0])));
}
