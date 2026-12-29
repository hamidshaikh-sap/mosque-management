import { z } from 'zod';
import { ASSISTANT_TOPICS, LONGEST_QUESTION } from '@mosque/domain';
import { Id, Instant, Language, LocalDate, Occasion, Slug, text } from './common.js';
import { EventKind } from './community.js';
import { Facilities, NextCongregation, ok, params, SlotOnDate, VisitInfo } from './pilot.js';
import { route } from './route.js';

export const AssistantTopic = z.enum(ASSISTANT_TOPICS).meta({ id: 'AssistantTopic' });

export const AssistantQuestion = z
  .strictObject({
    question: text(LONGEST_QUESTION).meta({
      description: 'What the visitor typed. It is never stored, logged or sent anywhere else.',
    }),
    language: Language.default('en'),
  })
  .meta({ id: 'AssistantQuestion' });

/** One thing the mosque published. The assistant says nothing that is not one of these. */
export const AssistantFact = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('congregation'), congregation: NextCongregation }),
    z.strictObject({
      kind: z.literal('friday'),
      date: LocalDate,
      slots: z.array(SlotOnDate).meta({ description: 'Only the Jumu’ah services of that day.' }),
    }),
    z.strictObject({
      kind: z.literal('occasion'),
      date: LocalDate,
      occasion: Occasion.nullable(),
      hijriLabel: z.string().nullable().meta({ description: 'As the mosque wrote it.' }),
    }),
    z.strictObject({
      kind: z.literal('event'),
      dateId: Id,
      eventKind: EventKind,
      title: z.string(),
      venue: z.string(),
      date: LocalDate,
      startsAt: Instant,
      endsAt: Instant,
      cancelled: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal('notice'),
      id: Id,
      title: z.string(),
      urgent: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal('campaign'),
      id: Id,
      title: z.string(),
      closesAt: Instant,
    }),
    z.strictObject({
      kind: z.literal('place'),
      address: z.string(),
      phone: z.string(),
      facilities: Facilities,
      visit: VisitInfo,
    }),
  ])
  .meta({ id: 'AssistantFact' });

export const ASSISTANT_PAGES = [
  'today',
  'events',
  'give',
  'help',
  'visit',
  'contact',
  'appointments',
  'classes',
  'volunteer',
] as const;

export const AssistantAnswer = z
  .strictObject({
    topic: AssistantTopic.nullable().meta({
      description: 'Null when the question was not understood.',
    }),
    outcome: z.enum(['answered', 'nothing_published', 'handed_over', 'not_understood']).meta({
      description:
        '`handed_over`: a ruling or an emergency, which only a person can answer. `nothing_published`: the mosque has not published this, so nothing is said about it.',
    }),
    facts: z.array(AssistantFact).max(10),
    page: z.enum(ASSISTANT_PAGES).nullable().meta({ description: 'Where the full details are.' }),
    phone: z
      .string()
      .meta({ description: 'The mosque, for anything the assistant cannot answer.' }),
    wording: z.string().nullable().meta({
      description:
        'Words from a language model, kept only when every number in them is in `facts`. Null: say the facts in the page’s own words.',
    }),
    checkedAt: Instant,
  })
  .meta({ id: 'AssistantAnswer' });

export const assistantRoutes = {
  askAssistant: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/assistant',
    tag: 'Assistant',
    access: 'public',
    summary:
      'Answer a question from what this mosque published. Reads public copies only, gives no rulings and works out no times.',
    params: params({ slug: Slug }),
    body: AssistantQuestion,
    responses: { 200: ok(AssistantAnswer) },
  }),
} as const;
