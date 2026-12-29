import { CARE_ENTRIES, CARE_OUTCOMES, CARE_STAGES, CARE_VOICES } from '@mosque/domain';
import { z } from 'zod';
import { Id, Instant, Language, Ok, Phone, Slug, text } from './common.js';
import { IdempotencyHeader, ok, page, pageQuery, params } from './pilot.js';
import { route } from './route.js';

/**
 * Somebody asks for a call and never says why: no request here has a place for a reason. Each kind
 * of staff reads only its own part. The reference is always in the body, never in an address.
 */

const Clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 17:00.')
  .meta({ description: 'The clock at the mosque.' });
const Weekdays = z
  .array(z.number().int().min(1).max(7))
  .min(1, 'Choose at least one day.')
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Name each day once.')
  .meta({ description: '1 is Monday, 7 is Sunday.' });
export const CallTimes = z
  .strictObject({ days: Weekdays, from: Clock, to: Clock })
  .meta({ id: 'CallTimes', description: 'When a call is safe and somebody is there to make it.' });
const Voice = z.enum(CARE_VOICES).meta({ id: 'CareVoice', description: 'Who should call.' });
const Stage = z.enum(CARE_STAGES).meta({ id: 'CareStage' });
const Outcome = z.enum(CARE_OUTCOMES).meta({ id: 'CareOutcome' });
const Late = z.boolean().meta({
  description:
    'The time of the next call has passed, or they were spoken to and wait too long for an answer.',
});
const Told = z.boolean().nullable().meta({
  description: 'Whether the person has heard the answer. Null while it is open.',
});
const EntryKind = z.enum(CARE_ENTRIES).meta({ id: 'CareEntryKind' });

// For anybody
const Hours = {
  phone: Phone,
  weekdays: Weekdays,
  opens: Clock,
  closes: Clock,
  replyDays: z.number().int().min(1).max(5).meta({
    description: 'Counted in days when somebody is there.',
  }),
};
export const HelpService = z
  .strictObject({
    ...Hours,
    accepting: z.boolean().meta({
      description: 'False when the mosque cannot answer now. The number still works.',
    }),
  })
  .meta({ id: 'HelpService' });
export const HelpInput = z
  .strictObject({
    name: z
      .string()
      .trim()
      .regex(
        /^\p{L}[\p{L}\p{M} .'’-]{0,39}$/u,
        'Use up to 40 letters. Any name you like is fine, and please do not write why.',
      ),
    phone: Phone,
    language: Language,
    voice: Voice,
    safe: CallTimes,
  })
  .meta({ id: 'HelpInput', description: 'It has no place for a reason, and refuses one.' });
const Reference = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^([2-9A-HJ-NP-Z]{4}[- ]?){2}[2-9A-HJ-NP-Z]{4}$/,
    'Enter the twelve letters and numbers of your reference.',
  );
export const HelpReceipt = z
  .strictObject({
    reference: z.string().meta({ description: 'Shown once. Nobody can look it up later.' }),
    callBy: Instant,
  })
  .meta({ id: 'HelpReceipt' });
export const HelpReference = z.strictObject({ reference: Reference }).meta({ id: 'HelpReference' });
export const HelpStatus = z
  .strictObject({
    stage: Stage,
    callBy: Instant,
    late: Late,
    lastCallAt: Instant.nullable(),
    spokeAt: Instant.nullable(),
    told: Told,
    canWithdraw: z.boolean(),
    reviewUntil: Instant.nullable().meta({
      description: 'Until then somebody else can be asked to look again. Null when nobody can.',
    }),
  })
  .meta({ id: 'HelpStatus', description: 'How far it is. No name, no number and no answer.' });

// For the care lead
export const HelpServiceInput = z
  .strictObject({ ...Hours, accepting: z.boolean() })
  .meta({ id: 'HelpServiceInput' });
export const HelpSettings = z
  .strictObject({
    service: HelpServiceInput.nullable(),
    caseworkers: z.number().int(),
    reviewers: z.number().int(),
    ready: z.boolean().meta({
      description:
        'A lead, a volunteer who is somebody else, and a reviewer who is not that volunteer. Without them no form opens.',
    }),
    full: z.boolean().meta({
      description: 'So many forms wait that no new one is taken. The number still works.',
    }),
  })
  .meta({ id: 'HelpSettings' });
const CaseFacts = {
  id: Id,
  name: z.string().nullable().meta({ description: 'Null once they took the request back.' }),
  language: Language,
  voice: Voice,
  safe: CallTimes,
  byPhone: z.boolean(),
  askedAt: Instant,
  callBy: Instant.meta({ description: 'Moves to the next safe day when nobody answered.' }),
  late: Late,
  lastCallAt: Instant.nullable(),
  spokeAt: Instant.nullable().meta({
    description: 'When the volunteer who has it now spoke to them.',
  }),
};
export const HelpRequest = z
  .strictObject({
    ...CaseFacts,
    stage: Stage,
    holder: z.strictObject({ id: Id, name: z.string(), hasAccess: z.boolean() }).nullable().meta({
      description: 'The volunteer who has it. Without access they cannot open it any more.',
    }),
    told: Told,
    hadIt: z.array(Id).meta({ description: 'Everybody who has it or had it.' }),
    reviewers: z.array(Id).meta({
      description: 'Who could review its answer now, because they never had it.',
    }),
    closedAt: Instant.nullable(),
    reviewUntil: Instant.nullable(),
  })
  .meta({ id: 'HelpRequest', description: 'For the lead: no number, note or answer.' });
export const Caseworker = z
  .strictObject({ id: Id, name: z.string(), cases: z.number().int() })
  .meta({ id: 'Caseworker' });

// For the volunteer with the case, and the reviewer who took its review
const PastReview = z.strictObject({
  result: z.enum(['stands', 'again']),
  reason: z.string(),
  told: Told,
  by: z.string(),
  decidedAt: Instant,
});
export const CaseFile = z
  .strictObject({
    ...CaseFacts,
    phone: z.string(),
    safety: z
      .strictObject({
        at: Instant.meta({ description: 'The moment this was worked out for.' }),
        now: z.boolean(),
        from: Instant.nullable(),
        until: Instant,
      })
      .meta({ description: 'Whether a call is safe now. If not, the next time it is.' }),
    tries: z.number().int().meta({
      description: 'On how many safe days you rang in vain since you have the case.',
    }),
    answers: z
      .array(
        z.strictObject({
          outcome: Outcome,
          reason: z.string(),
          told: z.boolean(),
          by: z.string(),
          decidedAt: Instant,
          review: PastReview.nullable(),
        }),
      )
      .meta({ description: 'Earlier answers, newest first.' }),
  })
  .meta({ id: 'CaseFile' });
export const MyCase = z.strictObject({ ...CaseFacts, safeNow: z.boolean() }).meta({ id: 'MyCase' });
export const CaseEntry = z
  .strictObject({
    id: Id,
    kind: EntryKind,
    body: z.string().nullable(),
    by: z.string(),
    writtenAt: Instant,
  })
  .meta({ id: 'CaseEntry' });
export const CaseEntryInput = z
  .strictObject({ kind: EntryKind, body: text(2000).nullable() })
  .refine((e) => e.kind !== 'note' || e.body !== null, { path: ['body'], message: 'Write a note.' })
  .meta({ id: 'CaseEntryInput' });
export const CaseDecisionInput = z
  .strictObject({
    outcome: Outcome,
    reason: text(2000).meta({
      description: 'For a reviewer. The person who asked cannot read it.',
    }),
    told: z.boolean().meta({ description: 'Whether the person has heard the answer.' }),
  })
  .meta({ id: 'CaseDecisionInput' });
export const CaseReview = z
  .strictObject({
    id: Id,
    askedAt: Instant,
    byPhone: z.boolean(),
    takenBy: z.string().nullable(),
    takenAt: Instant.nullable(),
    mine: z.boolean(),
  })
  .meta({ id: 'CaseReview', description: 'Whose it is appears only after taking it.' });
export const CaseReviewResult = z
  .discriminatedUnion('result', [
    z.strictObject({
      result: z.literal('stands'),
      reason: text(2000),
      told: z.boolean().meta({ description: 'Whether the person has heard that it stands.' }),
    }),
    z.strictObject({ result: z.literal('again'), reason: text(2000) }),
  ])
  .meta({ id: 'CaseReviewResult' });

const at = params({ slug: Slug });
const mosque = params({ mosqueId: Id });
const oneRequest = params({ mosqueId: Id, requestId: Id });
const oneReview = params({ mosqueId: Id, reviewId: Id });
const paged = z.strictObject(pageQuery);

export const careRoutes = {
  // For anybody, without an account
  getHelp: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/help',
    tag: 'Private help',
    access: 'public',
    summary: 'When somebody is at the phone, and whether the form is open',
    params: at,
    responses: { 200: ok(HelpService) },
  }),
  askForHelp: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/help',
    tag: 'Private help',
    access: 'public',
    summary: 'Ask for a call. The same key and details always give the same reference.',
    params: at,
    headers: IdempotencyHeader,
    body: HelpInput,
    responses: { 201: ok(HelpReceipt) },
  }),
  followHelp: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/help/status',
    tag: 'Private help',
    access: 'public',
    summary: 'How far a request is',
    params: at,
    body: HelpReference,
    responses: { 200: ok(HelpStatus) },
  }),
  askHelpReview: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/help/review',
    tag: 'Private help',
    access: 'public',
    summary: 'Ask somebody else to look at the answer',
    params: at,
    body: HelpReference,
    responses: { 200: ok(HelpStatus) },
  }),
  withdrawHelp: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/help/withdrawal',
    tag: 'Private help',
    access: 'public',
    summary: 'No longer need a call. The name, the number and the notes are erased at once.',
    params: at,
    body: HelpReference,
    responses: { 200: ok(HelpStatus) },
  }),

  // For the care lead
  getHelpService: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/help-service',
    tag: 'Private help',
    access: 'staff',
    summary: 'Hours, number, and whether enough people are there',
    params: mosque,
    responses: { 200: ok(HelpSettings) },
  }),
  saveHelpService: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/help-service',
    tag: 'Private help',
    access: 'staff',
    summary: 'Change the hours or the number, and open or close the form',
    params: mosque,
    body: HelpServiceInput,
    responses: { 200: ok(HelpSettings) },
  }),
  listHelpRequests: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/help-requests',
    tag: 'Private help',
    access: 'staff',
    summary: 'Open requests, the earliest promise first. Or finished ones, newest first.',
    params: mosque,
    query: z.strictObject({ ...pageQuery, view: z.enum(['open', 'finished']).default('open') }),
    responses: { 200: ok(page(HelpRequest)) },
  }),
  recordHelpRequest: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/help-requests',
    tag: 'Private help',
    access: 'staff',
    summary: 'Write a request down for somebody who called',
    params: mosque,
    headers: IdempotencyHeader,
    body: HelpInput,
    responses: { 201: ok(HelpReceipt) },
  }),
  listCaseworkers: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/caseworkers',
    tag: 'Private help',
    access: 'staff',
    summary: 'Volunteers who can be given a case now, and how many each has',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Caseworker)) },
  }),
  giveCase: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/help-requests/{requestId}/assignment',
    tag: 'Private help',
    access: 'staff',
    summary: 'Give a case to one volunteer, never to yourself. It closes for the one before.',
    params: oneRequest,
    body: z.strictObject({ personId: Id }).meta({ id: 'CaseAssignment' }),
    responses: { 200: ok(HelpRequest) },
  }),
  recordCaseReview: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/help-requests/{requestId}/review',
    tag: 'Private help',
    access: 'staff',
    summary: 'Ask for a review for somebody who called',
    params: oneRequest,
    responses: { 200: ok(HelpRequest) },
  }),
  recordHelpWithdrawal: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/help-requests/{requestId}/withdrawal',
    tag: 'Private help',
    access: 'staff',
    summary: 'Take a request back for somebody who called. Erases the name and the number.',
    params: oneRequest,
    responses: { 200: ok(HelpRequest) },
  }),

  // For the volunteer who has the case
  listMyCases: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/cases',
    tag: 'Cases',
    access: 'staff',
    summary: 'The cases you have, the earliest promise first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(MyCase)) },
  }),
  getMyCase: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/cases/{requestId}',
    tag: 'Cases',
    access: 'staff',
    summary: 'One case that you have',
    params: oneRequest,
    responses: { 200: ok(CaseFile) },
  }),
  listCaseEntries: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/cases/{requestId}/entries',
    tag: 'Cases',
    access: 'staff',
    summary: 'Calls and notes, newest first',
    params: oneRequest,
    query: paged,
    responses: { 200: ok(page(CaseEntry)) },
  }),
  addCaseEntry: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/cases/{requestId}/entries',
    tag: 'Cases',
    access: 'staff',
    summary: 'Write down a call or a note. It cannot be changed later.',
    params: oneRequest,
    headers: IdempotencyHeader,
    body: CaseEntryInput,
    responses: { 201: ok(Ok) },
  }),
  decideCase: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/cases/{requestId}/decision',
    tag: 'Cases',
    access: 'staff',
    summary: 'Finish a case. It closes for you.',
    params: oneRequest,
    headers: IdempotencyHeader,
    body: CaseDecisionInput,
    responses: { 201: ok(Ok) },
  }),
  returnCase: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/cases/{requestId}/return',
    tag: 'Cases',
    access: 'staff',
    summary: 'Give a case back, for example because you know the family',
    params: oneRequest,
    responses: { 200: ok(Ok) },
  }),

  // For the reviewer
  listCaseReviews: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/reviews',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Reviews that are not finished, oldest first. They say nothing about whose they are.',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(CaseReview)) },
  }),
  takeCaseReview: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}/take',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Take a review. Whoever had the case, or wrote the review down, cannot.',
    params: oneReview,
    body: z
      .strictObject({
        over: z.boolean().meta({ description: 'Take it over from the reviewer who has it now.' }),
      })
      .meta({ id: 'CaseReviewTake' }),
    responses: { 200: ok(Ok) },
  }),
  releaseCaseReview: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}/release',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Give a review back for another reviewer',
    params: oneReview,
    responses: { 200: ok(Ok) },
  }),
  getReviewedCase: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}',
    tag: 'Reviews',
    access: 'staff',
    summary: 'The case of a review that you took',
    params: oneReview,
    responses: { 200: ok(CaseFile) },
  }),
  listReviewEntries: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}/entries',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Calls and notes of a review that you took, newest first',
    params: oneReview,
    query: paged,
    responses: { 200: ok(page(CaseEntry)) },
  }),
  addReviewEntry: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}/entries',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Write down a call or a note during a review',
    params: oneReview,
    headers: IdempotencyHeader,
    body: CaseEntryInput,
    responses: { 201: ok(Ok) },
  }),
  finishCaseReview: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/reviews/{reviewId}/result',
    tag: 'Reviews',
    access: 'staff',
    summary: 'Let the answer stand, or ask for a fresh look by the care lead',
    params: oneReview,
    headers: IdempotencyHeader,
    body: CaseReviewResult,
    responses: { 201: ok(Ok) },
  }),
} as const;
