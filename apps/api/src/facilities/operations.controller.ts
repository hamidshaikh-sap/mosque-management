import { Controller } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { AppointmentsService } from './appointments.service.js';
import { EquipmentService } from './equipment.service.js';
import { ReportService } from './report.service.js';
import { RoomsService } from './rooms.service.js';

@Controller()
export class OperationsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly rooms: RoomsService,
    private readonly equipment: EquipmentService,
    private readonly reports: ReportService,
  ) {}

  @Endpoint(routes.openTimes)
  openTimes(
    @Cred() cred: Credential,
    @Input(routes.openTimes) { params, query }: InputOf<typeof routes.openTimes>,
  ) {
    return this.appointments.free(cred, params.slug, query);
  }
  @Endpoint(routes.myAppointments)
  myAppointments(
    @Cred() cred: Credential,
    @Input(routes.myAppointments) { query }: InputOf<typeof routes.myAppointments>,
  ) {
    return this.appointments.mine(cred, query);
  }
  @Endpoint(routes.makeAppointment)
  makeAppointment(
    @Cred() cred: Credential,
    @Input(routes.makeAppointment) { headers, body }: InputOf<typeof routes.makeAppointment>,
  ) {
    return this.appointments.make(cred, headers['idempotency-key'], body);
  }
  @Endpoint(routes.cancelAppointment)
  cancelAppointment(
    @Cred() cred: Credential,
    @Input(routes.cancelAppointment) { params }: InputOf<typeof routes.cancelAppointment>,
  ) {
    return this.appointments.cancel(cred, params.id);
  }
  @Endpoint(routes.listTimes)
  listTimes(
    @Cred() cred: Credential,
    @Input(routes.listTimes) { params, query }: InputOf<typeof routes.listTimes>,
  ) {
    return this.appointments.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.offerTimes)
  offerTimes(
    @Cred() cred: Credential,
    @Input(routes.offerTimes) { params, headers, body }: InputOf<typeof routes.offerTimes>,
  ) {
    return this.appointments.offer(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.withdrawTime)
  withdrawTime(
    @Cred() cred: Credential,
    @Input(routes.withdrawTime) { params }: InputOf<typeof routes.withdrawTime>,
  ) {
    return this.appointments.withdraw(cred, params.mosqueId, params.timeId);
  }
  @Endpoint(routes.makeAppointmentFor)
  makeAppointmentFor(
    @Cred() cred: Credential,
    @Input(routes.makeAppointmentFor)
    { params, headers, body }: InputOf<typeof routes.makeAppointmentFor>,
  ) {
    return this.appointments.makeFor(
      cred,
      params.mosqueId,
      params.timeId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.cancelAppointmentFor)
  cancelAppointmentFor(
    @Cred() cred: Credential,
    @Input(routes.cancelAppointmentFor) { params }: InputOf<typeof routes.cancelAppointmentFor>,
  ) {
    return this.appointments.cancelFor(cred, params.mosqueId, params.appointmentId);
  }
  @Endpoint(routes.listRooms)
  listRooms(
    @Cred() cred: Credential,
    @Input(routes.listRooms) { params, query }: InputOf<typeof routes.listRooms>,
  ) {
    return this.rooms.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.addRoom)
  addRoom(
    @Cred() cred: Credential,
    @Input(routes.addRoom) { params, body }: InputOf<typeof routes.addRoom>,
  ) {
    return this.rooms.add(cred, params.mosqueId, body);
  }
  @Endpoint(routes.changeRoom)
  changeRoom(
    @Cred() cred: Credential,
    @Input(routes.changeRoom) { params, body }: InputOf<typeof routes.changeRoom>,
  ) {
    return this.rooms.change(cred, params.mosqueId, params.roomId, body);
  }
  @Endpoint(routes.closeRoom)
  closeRoom(
    @Cred() cred: Credential,
    @Input(routes.closeRoom) { params, headers, body }: InputOf<typeof routes.closeRoom>,
  ) {
    return this.rooms.close(cred, params.mosqueId, params.roomId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.openRoom)
  openRoom(
    @Cred() cred: Credential,
    @Input(routes.openRoom) { params }: InputOf<typeof routes.openRoom>,
  ) {
    return this.rooms.open(cred, params.mosqueId, params.roomId, params.closureId);
  }
  @Endpoint(routes.listRoomBookings)
  listRoomBookings(
    @Cred() cred: Credential,
    @Input(routes.listRoomBookings) { params, query }: InputOf<typeof routes.listRoomBookings>,
  ) {
    return this.rooms.bookings(cred, params.mosqueId, {
      ...query,
      clashes: query.clashes === 'true',
    });
  }
  @Endpoint(routes.askForRoom)
  askForRoom(
    @Cred() cred: Credential,
    @Input(routes.askForRoom) { params, headers, body }: InputOf<typeof routes.askForRoom>,
  ) {
    return this.rooms.ask(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.decideRoomBooking)
  decideRoomBooking(
    @Cred() cred: Credential,
    @Input(routes.decideRoomBooking) { params, body }: InputOf<typeof routes.decideRoomBooking>,
  ) {
    return this.rooms.decide(cred, params.mosqueId, params.bookingId, body.decision);
  }
  @Endpoint(routes.cancelRoomBooking)
  cancelRoomBooking(
    @Cred() cred: Credential,
    @Input(routes.cancelRoomBooking) { params }: InputOf<typeof routes.cancelRoomBooking>,
  ) {
    return this.rooms.giveUp(cred, params.mosqueId, params.bookingId);
  }
  @Endpoint(routes.listItems)
  listItems(
    @Cred() cred: Credential,
    @Input(routes.listItems) { params, query }: InputOf<typeof routes.listItems>,
  ) {
    return this.equipment.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.addItem)
  addItem(
    @Cred() cred: Credential,
    @Input(routes.addItem) { params, body }: InputOf<typeof routes.addItem>,
  ) {
    return this.equipment.add(cred, params.mosqueId, body);
  }
  @Endpoint(routes.changeItem)
  changeItem(
    @Cred() cred: Credential,
    @Input(routes.changeItem) { params, body }: InputOf<typeof routes.changeItem>,
  ) {
    return this.equipment.change(cred, params.mosqueId, params.itemId, body);
  }
  @Endpoint(routes.lendItem)
  lendItem(
    @Cred() cred: Credential,
    @Input(routes.lendItem) { params, headers, body }: InputOf<typeof routes.lendItem>,
  ) {
    return this.equipment.lend(
      cred,
      params.mosqueId,
      params.itemId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.returnItem)
  returnItem(
    @Cred() cred: Credential,
    @Input(routes.returnItem) { params }: InputOf<typeof routes.returnItem>,
  ) {
    return this.equipment.giveBack(cred, params.mosqueId, params.itemId, params.loanId);
  }
  @Endpoint(routes.listRepairs)
  listRepairs(
    @Cred() cred: Credential,
    @Input(routes.listRepairs) { params, query }: InputOf<typeof routes.listRepairs>,
  ) {
    return this.equipment.repairs(cred, params.mosqueId, {
      ...query,
      closed: query.closed === 'true',
    });
  }
  @Endpoint(routes.reportRepair)
  reportRepair(
    @Cred() cred: Credential,
    @Input(routes.reportRepair) { params, headers, body }: InputOf<typeof routes.reportRepair>,
  ) {
    return this.equipment.report(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.assignRepair)
  assignRepair(
    @Cred() cred: Credential,
    @Input(routes.assignRepair) { params, body }: InputOf<typeof routes.assignRepair>,
  ) {
    return this.equipment.assign(cred, params.mosqueId, params.repairId, body.to);
  }
  @Endpoint(routes.closeRepair)
  closeRepair(
    @Cred() cred: Credential,
    @Input(routes.closeRepair) { params, body }: InputOf<typeof routes.closeRepair>,
  ) {
    return this.equipment.finish(cred, params.mosqueId, params.repairId, body.outcome);
  }
  @Endpoint(routes.getReport)
  getReport(
    @Cred() cred: Credential,
    @Input(routes.getReport) { params }: InputOf<typeof routes.getReport>,
  ) {
    return this.reports.month(cred, params.mosqueId, params.month);
  }
}
