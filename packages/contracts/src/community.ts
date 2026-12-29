import {
  AUDIENCES,
  EVENT_KINDS,
  isPushService,
  LONGEST_SERIES_DAYS,
  MESSAGE_CHANNELS,
  MESSAGE_TOPICS,
} from '@mosque/domain';
import { z } from 'zod';
import { Id, Instant, Language, LocalDate, Ok, Slug, text, TimeInput } from './common.js';
import { IdempotencyHeader, ok, page, pageQuery, params } from './pilot.js';
import { route } from './route.js';

// Events
export const EventKind = z.enum(EVENT_KINDS).meta({ id: 'EventKind' });
export const Audience = z.enum(AUDIENCES).meta({ id: 'Audience' });
const Words = z.strictObject({ title: text(120), about: text(2000) }).meta({ id: 'EventText' });
export const EventWords = z
  .strictObject({
    en: Words,
    ar: Words.optional(),
    ur: Words.optional(),
    bn: Words.optional(),
  })
  .meta({
    id: 'EventWords',
    description: 'English is always needed. It is shown where no other language exists.',
  });
const Seats = z.number().int().min(1).max(20);
const BookingRules = z
  .strictObject({
    capacity: z.number().int().min(1).max(5000),
    maxSeats: Seats.meta({
      description: 'The most places in one booking, for a family or a group.',
    }),
    offerMinutes: z.number().int().min(30).max(2880).meta({
      description:
        'How long a person on the waiting list has to accept a free place. Night hours do not count.',
    }),
  })
  .refine((b) => b.maxSeats <= b.capacity, {
    path: ['maxSeats'],
    message: 'One booking cannot be larger than the event.',
  })
  .meta({ id: 'BookingRules' });
export const EventInput = z
  .strictObject({
    kind: EventKind,
    audience: Audience,
    words: EventWords,
    venue: text(120),
    access: text(400).meta({
      description:
        'What a person needs to know before coming: steps, seating, hearing loop, interpreter.',
    }),
    startDate: LocalDate,
    time: TimeInput,
    minutes: z.number().int().min(5).max(1440),
    weeklyUntil: LocalDate.nullable().meta({
      description: `The last date of a weekly event, at most ${LONGEST_SERIES_DAYS} days later. Null for a single event.`,
    }),
    except: z.array(LocalDate).max(60),
    booking: BookingRules.nullable().meta({ description: 'Null when nobody needs to book.' }),
  })
  .meta({ id: 'EventInput' });
export const StaffEvent = z
  .strictObject({
    id: Id,
    version: z.number().int(),
    status: z.enum(['draft', 'approved', 'dropped']),
    event: EventInput,
    author: z.string(),
    mine: z.boolean().meta({ description: 'You wrote part of it, so another person approves it.' }),
    dates: z.array(
      z.strictObject({
        id: Id.nullable().meta({ description: 'Null until the event is approved.' }),
        date: LocalDate,
        startsAt: Instant,
        endsAt: Instant,
        cancelled: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'StaffEvent' });
export const EventDate = z
  .strictObject({
    id: Id,
    eventId: Id,
    kind: EventKind,
    audience: Audience,
    language: Language.meta({ description: 'The language of these words.' }),
    title: z.string(),
    about: z.string(),
    venue: z.string(),
    access: z.string(),
    date: LocalDate,
    startsAt: Instant,
    endsAt: Instant,
    cancelled: z.boolean(),
    booking: z
      .strictObject({
        capacity: z.number().int(),
        left: z.number().int().meta({
          description: 'Free places that anyone can book now. 0 while others wait.',
        }),
        waiting: z.number().int(),
        maxSeats: z.number().int(),
        offerMinutes: z.number().int(),
      })
      .nullable(),
  })
  .meta({ id: 'EventDate' });

// Bookings
export const BookingStatus = z
  .enum(['waiting', 'offered', 'booked', 'cancelled', 'lapsed'])
  .meta({ id: 'BookingStatus' });
const BookingInput = {
  seats: Seats,
  queue: z.boolean().meta({
    description: 'Join the waiting list when no place is free. Without it, a full date is refused.',
  }),
};
const Place = z.strictObject({ slug: Slug, name: z.string() }).nullable().meta({
  description: 'Null while the mosque is not listed.',
});
export const Booking = z
  .strictObject({
    id: Id,
    status: BookingStatus,
    seats: z.number().int(),
    joinedAt: Instant,
    offerEndsAt: Instant.nullable(),
    site: Place,
    event: EventDate,
  })
  .meta({ id: 'Booking' });
export const StaffBooking = z
  .strictObject({
    id: Id,
    status: BookingStatus,
    seats: z.number().int(),
    joinedAt: Instant,
    offerEndsAt: Instant.nullable(),
    name: z.string(),
    phone: z.string().nullable().meta({
      description: 'Only for a booking that the office made, and only when the person gave one.',
    }),
    atCounter: z.boolean(),
  })
  .meta({ id: 'StaffBooking' });

// Shifts
export const ShiftInput = z
  .strictObject({
    role: text(80),
    needs: text(400).nullable().meta({ description: 'What a helper must have or be able to do.' }),
    meet: text(120),
    date: LocalDate,
    time: TimeInput,
    minutes: z.number().int().min(15).max(720),
    people: z.number().int().min(1).max(100),
  })
  .meta({ id: 'ShiftInput' });
const HelperStatus = z.enum(['asked', 'confirmed', 'declined', 'withdrawn', 'released']);
const ShiftFields = {
  id: Id,
  role: z.string(),
  needs: z.string().nullable(),
  meet: z.string(),
  startsAt: Instant,
  endsAt: Instant,
  people: z.number().int(),
  confirmed: z.number().int(),
  cancelled: z.boolean(),
};
export const StaffShift = z
  .strictObject({
    ...ShiftFields,
    calledAt: Instant.nullable(),
    // Someone who stepped back is not named here, so nobody asks them why.
    helpers: z.array(
      z.strictObject({ id: Id, name: z.string(), status: HelperStatus.exclude(['withdrawn']) }),
    ),
  })
  .meta({ id: 'StaffShift' });
export const OpenShift = z
  .strictObject({
    ...ShiftFields,
    mine: z.strictObject({ id: Id, status: HelperStatus }).nullable(),
  })
  .meta({ id: 'OpenShift' });
export const MyShift = z
  .strictObject({ id: Id, status: HelperStatus, site: Place, shift: z.strictObject(ShiftFields) })
  .meta({ id: 'MyShift' });

// Messages
export const MessageTopic = z.enum(MESSAGE_TOPICS).meta({ id: 'MessageTopic' });
export const MessageChannel = z.enum(MESSAGE_CHANNELS).meta({ id: 'MessageChannel' });
export const MessageChoice = z
  .strictObject({
    orgId: Id,
    operator: z.string(),
    topic: MessageTopic,
    channel: MessageChannel,
    wanted: z.boolean(),
  })
  .meta({ id: 'MessageChoice' });
const StopLink = z.string().regex(/^[\w-]{43}$/);
const PushEndpoint = z
  .string()
  .max(1000)
  .refine(isPushService, 'This is not the address of a known push service.');

const mosque = params({ mosqueId: Id });
const event = params({ mosqueId: Id, eventId: Id });
const date = params({ mosqueId: Id, dateId: Id });
const shift = params({ mosqueId: Id, shiftId: Id });
const own = params({ id: Id });
const inLanguage = { language: Language.default('en') };

export const communityRoutes = {
  // What visitors read
  getEvents: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/events',
    tag: 'Events',
    access: 'public',
    summary: 'Coming dates of approved events, soonest first',
    params: params({ slug: Slug }),
    query: z.strictObject({ ...inLanguage, ...pageQuery }),
    responses: { 200: ok(page(EventDate)), 304: { description: 'Unchanged' } },
  }),
  getEventDate: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/events/{dateId}',
    tag: 'Events',
    access: 'public',
    summary: 'One date of an event',
    params: params({ slug: Slug, dateId: Id }),
    query: z.strictObject(inLanguage),
    responses: { 200: ok(EventDate), 304: { description: 'Unchanged' } },
  }),
  getMessageLink: route({
    method: 'get',
    path: '/v1/public/stop/{link}',
    tag: 'Messages',
    access: 'public',
    summary: 'The one choice that a link in a message belongs to. Reading it changes nothing.',
    params: params({ link: StopLink }),
    responses: { 200: ok(MessageChoice) },
  }),
  stopMessages: route({
    method: 'post',
    path: '/v1/public/stop/{link}',
    tag: 'Messages',
    access: 'public',
    summary: 'Stop these messages at once. No sign-in and no second step (RFC 8058).',
    params: params({ link: StopLink }),
    responses: { 200: ok(MessageChoice) },
  }),

  // What a member does for themselves
  myBookings: route({
    method: 'get',
    path: '/v1/me/bookings',
    tag: 'Bookings',
    access: 'member',
    summary: 'Your bookings at every mosque, newest first',
    query: z.strictObject({
      ...inLanguage,
      ...pageQuery,
      dateId: Id.optional().meta({ description: 'Only for this date of an event.' }),
    }),
    responses: { 200: ok(page(Booking)) },
  }),
  book: route({
    method: 'post',
    path: '/v1/me/bookings',
    tag: 'Bookings',
    access: 'member',
    summary: 'Book places, or join the waiting list. Asking twice gives the same booking.',
    headers: IdempotencyHeader,
    query: z.strictObject(inLanguage),
    body: z
      .strictObject({ slug: Slug, dateId: Id, ...BookingInput })
      .meta({ id: 'BookingRequest' }),
    responses: { 201: ok(Booking) },
  }),
  cancelBooking: route({
    method: 'post',
    path: '/v1/me/bookings/{id}/cancellation',
    tag: 'Bookings',
    access: 'member',
    summary: 'Give up your places, at any time before the start',
    params: own,
    query: z.strictObject(inLanguage),
    responses: { 200: ok(Booking) },
  }),
  acceptPlace: route({
    method: 'post',
    path: '/v1/me/bookings/{id}/acceptance',
    tag: 'Bookings',
    access: 'member',
    summary: 'Take the place you were offered from the waiting list',
    params: own,
    query: z.strictObject(inLanguage),
    responses: { 200: ok(Booking) },
  }),
  openShifts: route({
    method: 'get',
    path: '/v1/me/mosques/{slug}/shifts',
    tag: 'Shifts',
    access: 'member',
    summary: 'Coming shifts at one mosque and your own place on them',
    params: params({ slug: Slug }),
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(OpenShift)) },
  }),
  myShifts: route({
    method: 'get',
    path: '/v1/me/shifts',
    tag: 'Shifts',
    access: 'member',
    summary: 'Your shifts at every mosque, newest first',
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(MyShift)) },
  }),
  askForShift: route({
    method: 'post',
    path: '/v1/me/shifts',
    tag: 'Shifts',
    access: 'member',
    summary: 'Offer to help. The coordinator confirms.',
    body: z.strictObject({ slug: Slug, shiftId: Id }).meta({ id: 'ShiftOffer' }),
    responses: { 201: ok(MyShift) },
  }),
  withdrawFromShift: route({
    method: 'post',
    path: '/v1/me/shifts/{id}/withdrawal',
    tag: 'Shifts',
    access: 'member',
    summary: 'Step back from a shift. No reason is asked.',
    params: own,
    responses: { 200: ok(MyShift) },
  }),
  myMessages: route({
    method: 'get',
    path: '/v1/me/messages',
    tag: 'Messages',
    access: 'member',
    summary: 'What you chose to hear about. Anything not listed is off.',
    query: z.strictObject({
      slug: Slug.optional().meta({ description: 'Also name the operator of this mosque.' }),
    }),
    responses: {
      200: ok(
        z.strictObject({
          items: z.array(MessageChoice),
          operator: z.strictObject({ orgId: Id, name: z.string() }).nullable(),
          pushKey: z.string().nullable().meta({
            description:
              'The key a browser needs to receive messages. Null when that is not set up.',
          }),
        }),
      ),
    },
  }),
  chooseMessages: route({
    method: 'put',
    path: '/v1/me/messages',
    tag: 'Messages',
    access: 'member',
    summary: 'Start or stop one kind of message from one operator',
    body: z
      .strictObject({
        orgId: Id,
        topic: MessageTopic,
        channel: MessageChannel,
        wanted: z.boolean(),
      })
      .meta({ id: 'MessageChoiceUpdate' }),
    responses: { 200: ok(MessageChoice) },
  }),
  addDevice: route({
    method: 'post',
    path: '/v1/me/devices',
    tag: 'Messages',
    access: 'member',
    summary: 'Let this browser receive the messages you chose',
    body: z
      .strictObject({
        endpoint: PushEndpoint,
        keys: z.strictObject({
          p256dh: z.string().regex(/^[\w-]{87}=?$/),
          auth: z.string().regex(/^[\w-]{22}={0,2}$/),
        }),
      })
      .meta({ id: 'Device' }),
    responses: { 200: ok(Ok) },
  }),
  removeDevice: route({
    method: 'post',
    path: '/v1/me/devices/removal',
    tag: 'Messages',
    access: 'member',
    summary: 'Stop messages to this browser',
    body: z.strictObject({ endpoint: PushEndpoint }).meta({ id: 'DeviceRemoval' }),
    responses: { 200: ok(Ok) },
  }),

  // Events, for staff
  listEvents: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/events',
    tag: 'Events',
    access: 'staff',
    summary: 'Events for staff, newest first',
    params: mosque,
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(StaffEvent)) },
  }),
  createEvent: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/events',
    tag: 'Events',
    access: 'staff',
    summary: 'Prepare an event for a second person to approve',
    params: mosque,
    headers: IdempotencyHeader,
    body: EventInput,
    responses: { 201: ok(StaffEvent) },
  }),
  getEvent: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/events/{eventId}',
    tag: 'Events',
    access: 'staff',
    summary: 'One event with every date it will have',
    params: event,
    responses: { 200: ok(StaffEvent) },
  }),
  updateEvent: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/events/{eventId}',
    tag: 'Events',
    access: 'staff',
    summary: 'Correct an event before it is approved',
    params: event,
    body: z
      .strictObject({ from: z.number().int().min(1), event: EventInput })
      .meta({ id: 'EventUpdate' }),
    responses: { 200: ok(StaffEvent) },
  }),
  dropEvent: route({
    method: 'delete',
    path: '/v1/mosques/{mosqueId}/events/{eventId}',
    tag: 'Events',
    access: 'staff',
    summary: 'Give up a draft',
    params: event,
    responses: { 200: ok(Ok) },
  }),
  approveEvent: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/events/{eventId}/approval',
    tag: 'Events',
    access: 'staff',
    summary:
      'Publish exactly the version you read. Someone who wrote part of it cannot approve it.',
    params: event,
    body: z.strictObject({ version: z.number().int().min(1) }).meta({ id: 'EventApproval' }),
    responses: { 200: ok(StaffEvent) },
  }),
  cancelDates: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/event-dates/{dateId}/cancellation',
    tag: 'Events',
    access: 'staff',
    summary: 'Cancel one date, or that date and all later ones. This cannot be undone.',
    params: date,
    body: z.strictObject({ andLater: z.boolean() }).meta({ id: 'DateCancellation' }),
    responses: { 200: ok(StaffEvent) },
  }),

  // Bookings, for the coordinator
  listDates: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/event-dates',
    tag: 'Bookings',
    access: 'staff',
    summary: 'Coming dates with their places, soonest first',
    params: mosque,
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(EventDate)) },
  }),
  listBookings: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/event-dates/{dateId}/bookings',
    tag: 'Bookings',
    access: 'staff',
    summary: 'Who booked one date, in the order they joined',
    params: date,
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(StaffBooking).extend({ date: EventDate })) },
  }),
  bookAtCounter: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/event-dates/{dateId}/bookings',
    tag: 'Bookings',
    access: 'staff',
    summary: 'Book for someone at the counter or on the phone, by the same rules as online',
    params: date,
    headers: IdempotencyHeader,
    body: z
      .strictObject({
        name: text(120),
        phone: z
          .string()
          .trim()
          .regex(/^\+?[\d ()-]{7,20}$/, 'Use digits and spaces, such as 01632 960001.')
          .nullable(),
        ...BookingInput,
      })
      .meta({ id: 'CounterBooking' }),
    responses: { 201: ok(StaffBooking) },
  }),
  cancelForPerson: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/bookings/{bookingId}/cancellation',
    tag: 'Bookings',
    access: 'staff',
    summary: 'Cancel a booking because the person asked the office to',
    params: params({ mosqueId: Id, bookingId: Id }),
    responses: { 200: ok(StaffBooking) },
  }),
  acceptForPerson: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/bookings/{bookingId}/acceptance',
    tag: 'Bookings',
    access: 'staff',
    summary: 'Take an offered place because the person told the office',
    params: params({ mosqueId: Id, bookingId: Id }),
    responses: { 200: ok(StaffBooking) },
  }),

  // Shifts, for the coordinator
  listShifts: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/shifts',
    tag: 'Shifts',
    access: 'staff',
    summary: 'Coming shifts and who offered to help',
    params: mosque,
    query: z.strictObject(pageQuery),
    responses: { 200: ok(page(StaffShift)) },
  }),
  createShift: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/shifts',
    tag: 'Shifts',
    access: 'staff',
    summary: 'Ask for help at a fixed time',
    params: mosque,
    headers: IdempotencyHeader,
    body: ShiftInput,
    responses: { 201: ok(StaffShift) },
  }),
  cancelShift: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/shifts/{shiftId}/cancellation',
    tag: 'Shifts',
    access: 'staff',
    summary: 'Cancel a shift and free everyone on it',
    params: shift,
    responses: { 200: ok(StaffShift) },
  }),
  callForCover: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/shifts/{shiftId}/calls',
    tag: 'Shifts',
    access: 'staff',
    summary: 'Tell everyone who chose to hear about gaps. Nobody’s number is shown.',
    params: shift,
    responses: { 200: ok(StaffShift) },
  }),
  decideHelper: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/shifts/{shiftId}/helpers/{helperId}',
    tag: 'Shifts',
    access: 'staff',
    summary: 'Confirm or decline an offer of help, or free a confirmed helper',
    params: params({ mosqueId: Id, shiftId: Id, helperId: Id }),
    body: z
      .strictObject({ decision: z.enum(['confirm', 'decline', 'release']) })
      .meta({ id: 'HelperDecision' }),
    responses: { 200: ok(StaffShift) },
  }),
} as const;
