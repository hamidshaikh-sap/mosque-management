import { APPOINTMENT_KINDS, SMALLEST_GROUP } from '@mosque/domain';
import { z } from 'zod';
import { Id, Instant, LocalDate, Phone, Place, Slug, text, TimeInput } from './common.js';
import { Audience } from './community.js';
import { IdempotencyHeader, ok, page, pageQuery, params } from './pilot.js';
import { route } from './route.js';

const Minutes = (most: number) => z.number().int().min(5).max(most);
const flag = (name: string) =>
  z.enum(['true', 'false']).default('false').meta({ description: name });

// Appointments. A funeral is not one of the kinds: people call for that.
export const AppointmentKind = z.enum(APPOINTMENT_KINDS).meta({ id: 'AppointmentKind' });
const AppointmentStatus = z.enum(['booked', 'cancelled', 'released']).meta({
  id: 'AppointmentStatus',
  description: 'Released: the office withdrew the time.',
});
const TimeFields = {
  id: Id,
  kind: AppointmentKind,
  place: z.string(),
  startsAt: Instant,
  endsAt: Instant,
};
const Visitors = z.number().int().min(1).max(200).meta({ description: 'How many people come.' });
export const OpenTime = z.strictObject(TimeFields).meta({ id: 'OpenTime' });
export const MyAppointment = z
  .strictObject({
    id: Id,
    status: AppointmentStatus,
    people: z.number().int(),
    phone: z.string().nullable(),
    site: Place,
    time: OpenTime,
  })
  .meta({ id: 'MyAppointment' });
export const AppointmentTimesInput = z
  .strictObject({
    kind: AppointmentKind,
    place: text(120),
    date: LocalDate,
    time: TimeInput,
    minutes: Minutes(240),
    count: z.number().int().min(1).max(24).meta({
      description: 'How many times to offer, one after the other.',
    }),
  })
  .meta({ id: 'AppointmentTimesInput' });
export const CounterAppointment = z
  .strictObject({ name: text(120), phone: Phone.nullable(), people: Visitors })
  .meta({ id: 'CounterAppointment' });
export const StaffTime = z
  .strictObject({
    ...TimeFields,
    withdrawn: z.boolean(),
    visitors: z
      .array(
        z.strictObject({
          id: Id,
          name: z.string(),
          phone: z.string().nullable(),
          people: z.number().int(),
          status: AppointmentStatus.exclude(['cancelled']),
        }),
      )
      .meta({
        description: 'Who comes. After a withdrawal: who had the time and may need a call.',
      }),
  })
  .meta({ id: 'StaffTime' });

// Rooms
export const RoomInput = z
  .strictObject({
    name: text(80),
    holds: z.number().int().min(1).max(20000).nullable().meta({
      description: 'How many people it holds. Null when nobody has checked.',
    }),
    notes: text(400).nullable(),
  })
  .meta({ id: 'RoomInput' });
export const RoomUpdate = RoomInput.extend({ inUse: z.boolean() }).meta({ id: 'RoomUpdate' });
export const StaffRoom = z
  .strictObject({
    id: Id,
    ...RoomInput.shape,
    name: z.string(),
    notes: z.string().nullable(),
    inUse: z.boolean(),
    closures: z
      .array(
        z.strictObject({
          id: Id,
          from: Instant,
          until: Instant.nullable().meta({ description: 'Null while nobody knows.' }),
          reason: z.string(),
          by: z.string(),
        }),
      )
      .meta({ description: 'Now and later.' }),
    clashes: z.number().int().meta({
      description: 'Coming bookings that fall in a closure and need another room or time.',
    }),
  })
  .meta({ id: 'StaffRoom' });
const LocalMoment = z.strictObject({ date: LocalDate, time: TimeInput });
export const ClosureInput = z
  .strictObject({
    from: LocalMoment,
    until: LocalMoment.nullable().meta({ description: 'Null while nobody knows.' }),
    reason: text(200),
  })
  .meta({ id: 'ClosureInput' });
export const RoomBookingInput = z
  .strictObject({
    roomId: Id,
    purpose: text(120),
    date: LocalDate,
    time: TimeInput,
    minutes: Minutes(1440),
  })
  .meta({ id: 'RoomBookingInput' });
export const RoomBooking = z
  .strictObject({
    id: Id,
    room: z.strictObject({ id: Id, name: z.string() }),
    purpose: z.string(),
    startsAt: Instant,
    endsAt: Instant,
    status: z.enum(['asked', 'approved', 'declined', 'cancelled']),
    askedBy: z.string(),
    mine: z.boolean(),
    closed: z.string().nullable().meta({
      description: 'Why the room is closed at that time. This booking needs another room or time.',
    }),
  })
  .meta({ id: 'RoomBooking' });

// Equipment
export const ItemInput = z
  .strictObject({ name: text(80), keptAt: text(120) })
  .meta({ id: 'ItemInput' });
export const ItemUpdate = ItemInput.extend({ inUse: z.boolean() }).meta({ id: 'ItemUpdate' });
export const LoanInput = z
  .strictObject({ borrower: text(120), phone: Phone.nullable(), dueOn: LocalDate })
  .meta({ id: 'LoanInput' });
export const StaffItem = z
  .strictObject({
    id: Id,
    name: z.string(),
    keptAt: z.string(),
    inUse: z.boolean(),
    loan: z
      .strictObject({
        id: Id,
        borrower: z.string(),
        phone: z.string().nullable(),
        dueOn: LocalDate,
        overdue: z.boolean(),
        lentAt: Instant,
      })
      .nullable(),
  })
  .meta({ id: 'StaffItem' });

// Repairs
export const RepairInput = z
  .strictObject({
    title: text(120),
    detail: text(1000).nullable(),
    danger: z.boolean().meta({ description: 'Somebody could be hurt.' }),
    barrier: z.boolean().meta({ description: 'It keeps someone from getting in or taking part.' }),
    roomId: Id.nullable(),
    itemId: Id.nullable(),
  })
  .refine((r) => r.roomId === null || r.itemId === null, {
    path: ['itemId'],
    message: 'Choose a room or an item, not both.',
  })
  .meta({ id: 'RepairInput' });
export const RepairAssignment = z.strictObject({ to: text(120) }).meta({ id: 'RepairAssignment' });
export const RepairClosure = z.strictObject({ outcome: text(400) }).meta({ id: 'RepairClosure' });
export const Repair = z
  .strictObject({
    id: Id,
    title: z.string(),
    detail: z.string().nullable(),
    danger: z.boolean(),
    barrier: z.boolean(),
    about: z.string().nullable().meta({ description: 'The name of the room or item.' }),
    status: z.enum(['open', 'assigned', 'closed']),
    reportedAt: Instant,
    reportedBy: z.string(),
    assignedTo: z.string().nullable(),
    outcome: z.string().nullable(),
    closedAt: Instant.nullable(),
  })
  .meta({ id: 'Repair' });

// The monthly review
const Count = z.number().int().min(0);
/** A small group can never leave the service, even by mistake: this shape has no room for it. */
const few = z.union([z.literal(0), z.number().int().min(SMALLEST_GROUP)]).nullable();
export const People = few.meta({
  id: 'People',
  description: `Counts people or families. Null means fewer than ${SMALLEST_GROUP}, who could be recognised.`,
});
const byGroup = <K extends z.ZodEnum>(group: K) =>
  z.strictObject({
    groups: z.record(group, People),
    total: few.meta({
      description: 'Null when a group is hidden, because the total would reveal it.',
    }),
  });
export const Month = z
  .string()
  .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Use a year and month, such as 2027-07.')
  .meta({ id: 'Month' });
export const MonthlyReport = z
  .strictObject({
    month: Month,
    events: z.strictObject({ held: Count, cancelled: Count, places: byGroup(Audience) }),
    shifts: z.strictObject({
      held: Count,
      cancelled: Count,
      short: Count.meta({ description: 'Went ahead with fewer helpers than needed.' }),
    }),
    rooms: z.strictObject({
      used: Count,
      unanswered: Count.meta({ description: 'Asked for, and the time passed without an answer.' }),
    }),
    appointments: z.strictObject({
      offered: Count,
      taken: byGroup(AppointmentKind).meta({ description: 'Often one family for each.' }),
    }),
    repairs: z.strictObject({
      reported: Count,
      closed: Count,
      open: Count.meta({ description: 'Still open at the end of the month.' }),
      dangers: Count.meta({ description: 'Of those, how many could hurt somebody.' }),
      barriers: Count.meta({ description: 'Of those, how many keep someone out.' }),
      recurring: z
        .array(z.strictObject({ name: z.string(), times: Count }))
        .meta({ description: 'Rooms and items with two or more faults in the last three months.' }),
    }),
    access: z.strictObject({ given: Count, ended: Count }),
  })
  .meta({ id: 'MonthlyReport' });

const mosque = params({ mosqueId: Id });
const time = params({ mosqueId: Id, timeId: Id });
const room = params({ mosqueId: Id, roomId: Id });
const booking = params({ mosqueId: Id, bookingId: Id });
const item = params({ mosqueId: Id, itemId: Id });
const repair = params({ mosqueId: Id, repairId: Id });
const paged = z.strictObject(pageQuery);

export const operationsRoutes = {
  // What a member does for themselves
  openTimes: route({
    method: 'get',
    path: '/v1/me/mosques/{slug}/appointment-times',
    tag: 'Appointments',
    access: 'member',
    summary: 'Free appointment times at one mosque, soonest first',
    params: params({ slug: Slug }),
    query: z.strictObject({ ...pageQuery, kind: AppointmentKind.optional() }),
    responses: { 200: ok(page(OpenTime)) },
  }),
  myAppointments: route({
    method: 'get',
    path: '/v1/me/appointments',
    tag: 'Appointments',
    access: 'member',
    summary: 'Your appointments at every mosque, newest first',
    query: paged,
    responses: { 200: ok(page(MyAppointment)) },
  }),
  makeAppointment: route({
    method: 'post',
    path: '/v1/me/appointments',
    tag: 'Appointments',
    access: 'member',
    summary: 'Take a free time. No reason is asked, and none can be sent.',
    headers: IdempotencyHeader,
    body: z
      .strictObject({ slug: Slug, timeId: Id, people: Visitors, phone: Phone.nullable() })
      .meta({ id: 'AppointmentRequest' }),
    responses: { 201: ok(MyAppointment) },
  }),
  cancelAppointment: route({
    method: 'post',
    path: '/v1/me/appointments/{id}/cancellation',
    tag: 'Appointments',
    access: 'member',
    summary: 'Give your time back, at any moment before it starts',
    params: params({ id: Id }),
    responses: { 200: ok(MyAppointment) },
  }),

  // Appointments, for the coordinator
  listTimes: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/appointment-times',
    tag: 'Appointments',
    access: 'staff',
    summary: 'Coming times and who has them, soonest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(StaffTime)) },
  }),
  offerTimes: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/appointment-times',
    tag: 'Appointments',
    access: 'staff',
    summary: 'Offer one time, or several one after the other',
    params: mosque,
    headers: IdempotencyHeader,
    body: AppointmentTimesInput,
    responses: { 201: ok(z.strictObject({ items: z.array(StaffTime) })) },
  }),
  withdrawTime: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/appointment-times/{timeId}/withdrawal',
    tag: 'Appointments',
    access: 'staff',
    summary: 'Withdraw a time. Whoever had it is released, and stays listed so you can call.',
    params: time,
    responses: { 200: ok(StaffTime) },
  }),
  makeAppointmentFor: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/appointment-times/{timeId}/appointments',
    tag: 'Appointments',
    access: 'staff',
    summary: 'Give a time to someone at the counter or on the phone',
    params: time,
    headers: IdempotencyHeader,
    body: CounterAppointment,
    responses: { 201: ok(StaffTime) },
  }),
  cancelAppointmentFor: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/appointments/{appointmentId}/cancellation',
    tag: 'Appointments',
    access: 'staff',
    summary: 'Cancel because the person asked the office to. The time is free again.',
    params: params({ mosqueId: Id, appointmentId: Id }),
    responses: { 200: ok(StaffTime) },
  }),

  // Rooms
  listRooms: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/rooms',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Rooms, when they are closed, and how many bookings that affects',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(StaffRoom)) },
  }),
  addRoom: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/rooms',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Add a room',
    params: mosque,
    body: RoomInput,
    responses: { 201: ok(StaffRoom) },
  }),
  changeRoom: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/rooms/{roomId}',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Correct a room, or take it out of use',
    params: room,
    body: RoomUpdate,
    responses: { 200: ok(StaffRoom) },
  }),
  closeRoom: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/rooms/{roomId}/closures',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Block dates. Bookings already there stay and are marked.',
    params: room,
    headers: IdempotencyHeader,
    body: ClosureInput,
    responses: { 201: ok(StaffRoom) },
  }),
  openRoom: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/rooms/{roomId}/closures/{closureId}/end',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Open the room again now, or drop a closure that has not started',
    params: params({ mosqueId: Id, roomId: Id, closureId: Id }),
    responses: { 200: ok(StaffRoom) },
  }),
  listRoomBookings: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/room-bookings',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Coming bookings of rooms, soonest first',
    params: mosque,
    query: z.strictObject({
      ...pageQuery,
      clashes: flag('Only those that fall in a closure.'),
    }),
    responses: { 200: ok(page(RoomBooking)) },
  }),
  askForRoom: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/room-bookings',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Ask for a room. It is held until the caretaker answers.',
    params: mosque,
    headers: IdempotencyHeader,
    body: RoomBookingInput,
    responses: { 201: ok(RoomBooking) },
  }),
  decideRoomBooking: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/room-bookings/{bookingId}/decision',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Approve, decline or cancel a booking, as the caretaker',
    params: booking,
    body: z
      .strictObject({ decision: z.enum(['approve', 'decline', 'cancel']) })
      .meta({ id: 'RoomDecision' }),
    responses: { 200: ok(RoomBooking) },
  }),
  cancelRoomBooking: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/room-bookings/{bookingId}/cancellation',
    tag: 'Rooms',
    access: 'staff',
    summary: 'Give up a room that you asked for',
    params: booking,
    responses: { 200: ok(RoomBooking) },
  }),

  // Equipment
  listItems: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/equipment',
    tag: 'Equipment',
    access: 'staff',
    summary: 'Equipment and who has it now',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(StaffItem)) },
  }),
  addItem: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/equipment',
    tag: 'Equipment',
    access: 'staff',
    summary: 'Add an item',
    params: mosque,
    body: ItemInput,
    responses: { 201: ok(StaffItem) },
  }),
  changeItem: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/equipment/{itemId}',
    tag: 'Equipment',
    access: 'staff',
    summary: 'Correct an item, or take it out of use',
    params: item,
    body: ItemUpdate,
    responses: { 200: ok(StaffItem) },
  }),
  lendItem: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/equipment/{itemId}/loans',
    tag: 'Equipment',
    access: 'staff',
    summary: 'Lend an item to one person until a date',
    params: item,
    headers: IdempotencyHeader,
    body: LoanInput,
    responses: { 201: ok(StaffItem) },
  }),
  returnItem: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/equipment/{itemId}/loans/{loanId}/return',
    tag: 'Equipment',
    access: 'staff',
    summary: 'The item is back',
    params: params({ mosqueId: Id, itemId: Id, loanId: Id }),
    responses: { 200: ok(StaffItem) },
  }),

  // Repairs
  listRepairs: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/repairs',
    tag: 'Repairs',
    access: 'staff',
    summary: 'What needs repair: dangers first, then the oldest. Or what was closed, newest first.',
    params: mosque,
    query: z.strictObject({ ...pageQuery, closed: flag('Only closed reports.') }),
    responses: { 200: ok(page(Repair)) },
  }),
  reportRepair: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/repairs',
    tag: 'Repairs',
    access: 'staff',
    summary: 'Report something that is broken or unsafe',
    params: mosque,
    headers: IdempotencyHeader,
    body: RepairInput,
    responses: { 201: ok(Repair) },
  }),
  assignRepair: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/repairs/{repairId}/assignment',
    tag: 'Repairs',
    access: 'staff',
    summary: 'Say who repairs it, a person or a firm',
    params: repair,
    body: RepairAssignment,
    responses: { 200: ok(Repair) },
  }),
  closeRepair: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/repairs/{repairId}/closure',
    tag: 'Repairs',
    access: 'staff',
    summary: 'Close a report and say what was done',
    params: repair,
    body: RepairClosure,
    responses: { 200: ok(Repair) },
  }),

  // The monthly review
  getReport: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/reports/{month}',
    tag: 'Reports',
    access: 'staff',
    summary: 'Totals for one month that has ended. No names, and no small groups.',
    params: params({ mosqueId: Id, month: Month }),
    responses: { 200: ok(MonthlyReport) },
  }),
} as const;
