import { Controller, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { conditional } from '../http/conditional.js';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { BookingsService } from './bookings.service.js';
import { EventsService } from './events.service.js';
import { MessagesService } from './messages.service.js';
import { ShiftsService } from './shifts.service.js';

@Controller()
export class CommunityController {
  constructor(
    private readonly events: EventsService,
    private readonly bookings: BookingsService,
    private readonly shifts: ShiftsService,
    private readonly messages: MessagesService,
  ) {}

  @Endpoint(routes.getEvents)
  async getEvents(
    @Input(routes.getEvents) { params, query }: InputOf<typeof routes.getEvents>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return conditional(
      request,
      reply,
      await this.events.coming(params.slug, query.language, query),
    );
  }
  @Endpoint(routes.getEventDate)
  async getEventDate(
    @Input(routes.getEventDate) { params, query }: InputOf<typeof routes.getEventDate>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return conditional(
      request,
      reply,
      await this.events.one(params.slug, params.dateId, query.language),
    );
  }
  @Endpoint(routes.getMessageLink)
  getMessageLink(@Input(routes.getMessageLink) { params }: InputOf<typeof routes.getMessageLink>) {
    return this.messages.link(params.link);
  }
  @Endpoint(routes.stopMessages)
  stopMessages(@Input(routes.stopMessages) { params }: InputOf<typeof routes.stopMessages>) {
    return this.messages.stop(params.link);
  }
  @Endpoint(routes.myBookings)
  myBookings(
    @Cred() cred: Credential,
    @Input(routes.myBookings) { query }: InputOf<typeof routes.myBookings>,
  ) {
    return this.bookings.mine(cred, query.language, query);
  }
  @Endpoint(routes.book)
  book(
    @Cred() cred: Credential,
    @Input(routes.book) { query, headers, body }: InputOf<typeof routes.book>,
  ) {
    return this.bookings.book(cred, headers['idempotency-key'], body, query.language);
  }
  @Endpoint(routes.cancelBooking)
  cancelBooking(
    @Cred() cred: Credential,
    @Input(routes.cancelBooking) { params, query }: InputOf<typeof routes.cancelBooking>,
  ) {
    return this.bookings.cancel(cred, params.id, query.language);
  }
  @Endpoint(routes.acceptPlace)
  acceptPlace(
    @Cred() cred: Credential,
    @Input(routes.acceptPlace) { params, query }: InputOf<typeof routes.acceptPlace>,
  ) {
    return this.bookings.accept(cred, params.id, query.language);
  }
  @Endpoint(routes.openShifts)
  openShifts(
    @Cred() cred: Credential,
    @Input(routes.openShifts) { params, query }: InputOf<typeof routes.openShifts>,
  ) {
    return this.shifts.open(cred, params.slug, query);
  }
  @Endpoint(routes.myShifts)
  myShifts(
    @Cred() cred: Credential,
    @Input(routes.myShifts) { query }: InputOf<typeof routes.myShifts>,
  ) {
    return this.shifts.mine(cred, query);
  }
  @Endpoint(routes.askForShift)
  askForShift(
    @Cred() cred: Credential,
    @Input(routes.askForShift) { body }: InputOf<typeof routes.askForShift>,
  ) {
    return this.shifts.ask(cred, body);
  }
  @Endpoint(routes.withdrawFromShift)
  withdrawFromShift(
    @Cred() cred: Credential,
    @Input(routes.withdrawFromShift) { params }: InputOf<typeof routes.withdrawFromShift>,
  ) {
    return this.shifts.withdraw(cred, params.id);
  }
  @Endpoint(routes.myMessages)
  myMessages(
    @Cred() cred: Credential,
    @Input(routes.myMessages) { query }: InputOf<typeof routes.myMessages>,
  ) {
    return this.messages.mine(cred, query.slug);
  }

  @Endpoint(routes.chooseMessages)
  chooseMessages(
    @Cred() cred: Credential,
    @Input(routes.chooseMessages) { body }: InputOf<typeof routes.chooseMessages>,
  ) {
    return this.messages.choose(cred, body);
  }
  @Endpoint(routes.addDevice)
  addDevice(
    @Cred() cred: Credential,
    @Input(routes.addDevice) { body }: InputOf<typeof routes.addDevice>,
  ) {
    return this.messages.addDevice(cred, body);
  }
  @Endpoint(routes.removeDevice)
  removeDevice(
    @Cred() cred: Credential,
    @Input(routes.removeDevice) { body }: InputOf<typeof routes.removeDevice>,
  ) {
    return this.messages.removeDevice(cred, body.endpoint);
  }
  @Endpoint(routes.listEvents)
  listEvents(
    @Cred() cred: Credential,
    @Input(routes.listEvents) { params, query }: InputOf<typeof routes.listEvents>,
  ) {
    return this.events.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.createEvent)
  createEvent(
    @Cred() cred: Credential,
    @Input(routes.createEvent) { params, headers, body }: InputOf<typeof routes.createEvent>,
  ) {
    return this.events.create(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.getEvent)
  getEvent(
    @Cred() cred: Credential,
    @Input(routes.getEvent) { params }: InputOf<typeof routes.getEvent>,
  ) {
    return this.events.get(cred, params.mosqueId, params.eventId);
  }
  @Endpoint(routes.updateEvent)
  updateEvent(
    @Cred() cred: Credential,
    @Input(routes.updateEvent) { params, body }: InputOf<typeof routes.updateEvent>,
  ) {
    return this.events.update(cred, params.mosqueId, params.eventId, body);
  }
  @Endpoint(routes.dropEvent)
  dropEvent(
    @Cred() cred: Credential,
    @Input(routes.dropEvent) { params }: InputOf<typeof routes.dropEvent>,
  ) {
    return this.events.drop(cred, params.mosqueId, params.eventId);
  }
  @Endpoint(routes.approveEvent)
  approveEvent(
    @Cred() cred: Credential,
    @Input(routes.approveEvent) { params, body }: InputOf<typeof routes.approveEvent>,
  ) {
    return this.events.approve(cred, params.mosqueId, params.eventId, body.version);
  }
  @Endpoint(routes.cancelDates)
  cancelDates(
    @Cred() cred: Credential,
    @Input(routes.cancelDates) { params, body }: InputOf<typeof routes.cancelDates>,
  ) {
    return this.events.cancelDates(cred, params.mosqueId, params.dateId, body.andLater);
  }
  @Endpoint(routes.listDates)
  listDates(
    @Cred() cred: Credential,
    @Input(routes.listDates) { params, query }: InputOf<typeof routes.listDates>,
  ) {
    return this.bookings.dates(cred, params.mosqueId, query);
  }
  @Endpoint(routes.listBookings)
  listBookings(
    @Cred() cred: Credential,
    @Input(routes.listBookings) { params, query }: InputOf<typeof routes.listBookings>,
  ) {
    return this.bookings.list(cred, params.mosqueId, params.dateId, query);
  }
  @Endpoint(routes.bookAtCounter)
  bookAtCounter(
    @Cred() cred: Credential,
    @Input(routes.bookAtCounter) { params, headers, body }: InputOf<typeof routes.bookAtCounter>,
  ) {
    return this.bookings.bookAtCounter(
      cred,
      params.mosqueId,
      params.dateId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.cancelForPerson)
  cancelForPerson(
    @Cred() cred: Credential,
    @Input(routes.cancelForPerson) { params }: InputOf<typeof routes.cancelForPerson>,
  ) {
    return this.bookings.cancelFor(cred, params.mosqueId, params.bookingId);
  }
  @Endpoint(routes.acceptForPerson)
  acceptForPerson(
    @Cred() cred: Credential,
    @Input(routes.acceptForPerson) { params }: InputOf<typeof routes.acceptForPerson>,
  ) {
    return this.bookings.acceptFor(cred, params.mosqueId, params.bookingId);
  }
  @Endpoint(routes.listShifts)
  listShifts(
    @Cred() cred: Credential,
    @Input(routes.listShifts) { params, query }: InputOf<typeof routes.listShifts>,
  ) {
    return this.shifts.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.createShift)
  createShift(
    @Cred() cred: Credential,
    @Input(routes.createShift) { params, headers, body }: InputOf<typeof routes.createShift>,
  ) {
    return this.shifts.create(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.cancelShift)
  cancelShift(
    @Cred() cred: Credential,
    @Input(routes.cancelShift) { params }: InputOf<typeof routes.cancelShift>,
  ) {
    return this.shifts.cancel(cred, params.mosqueId, params.shiftId);
  }
  @Endpoint(routes.callForCover)
  callForCover(
    @Cred() cred: Credential,
    @Input(routes.callForCover) { params }: InputOf<typeof routes.callForCover>,
  ) {
    return this.shifts.call(cred, params.mosqueId, params.shiftId);
  }
  @Endpoint(routes.decideHelper)
  decideHelper(
    @Cred() cred: Credential,
    @Input(routes.decideHelper) { params, body }: InputOf<typeof routes.decideHelper>,
  ) {
    return this.shifts.decide(
      cred,
      params.mosqueId,
      params.shiftId,
      params.helperId,
      body.decision,
    );
  }
}
