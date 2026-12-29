import { Controller, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { WorshipService } from './worship.service.js';

@Controller()
export class WorshipController {
  constructor(private readonly worship: WorshipService) {}

  @Endpoint(routes.createDraft)
  createDraft(
    @Cred() cred: Credential,
    @Input(routes.createDraft) { params, headers, body }: InputOf<typeof routes.createDraft>,
  ) {
    return this.worship.createDraft(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.listDrafts)
  listDrafts(
    @Cred() cred: Credential,
    @Input(routes.listDrafts) { params, query }: InputOf<typeof routes.listDrafts>,
  ) {
    return this.worship.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.getDraft)
  getDraft(
    @Cred() cred: Credential,
    @Input(routes.getDraft) { params }: InputOf<typeof routes.getDraft>,
  ) {
    return this.worship.get(cred, params.mosqueId, params.draftId);
  }
  @Endpoint(routes.rejectDraft)
  rejectDraft(
    @Cred() cred: Credential,
    @Input(routes.rejectDraft) { params, body }: InputOf<typeof routes.rejectDraft>,
  ) {
    return this.worship.reject(cred, params.mosqueId, params.draftId, body.reason);
  }
  @Endpoint(routes.takeBackDraft)
  takeBackDraft(
    @Cred() cred: Credential,
    @Input(routes.takeBackDraft) { params }: InputOf<typeof routes.takeBackDraft>,
  ) {
    return this.worship.takeBack(cred, params.mosqueId, params.draftId);
  }
  @Endpoint(routes.listStaffDays)
  listStaffDays(
    @Cred() cred: Credential,
    @Input(routes.listStaffDays) { params, query }: InputOf<typeof routes.listStaffDays>,
  ) {
    return this.worship.days(cred, params.mosqueId, query);
  }
  @Endpoint(routes.getStaffDay)
  async getStaffDay(
    @Cred() cred: Credential,
    @Input(routes.getStaffDay) { params }: InputOf<typeof routes.getStaffDay>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { etag, body } = await this.worship.day(cred, params.mosqueId, params.date);
    void reply.header('etag', etag);
    return body;
  }
  @Endpoint(routes.publishDay)
  async publishDay(
    @Cred() cred: Credential,
    @Input(routes.publishDay) { params, headers, body }: InputOf<typeof routes.publishDay>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = {
      key: headers['idempotency-key'],
      ifMatch: headers['if-match'],
      draftId: body.draftId,
    };
    const result = await this.worship.publish(cred, params.mosqueId, params.date, request);
    void reply.header('etag', result.etag);
    return result;
  }
  @Endpoint(routes.importDays)
  importDays(
    @Cred() cred: Credential,
    @Input(routes.importDays) { params, headers, body }: InputOf<typeof routes.importDays>,
  ) {
    return this.worship.import(cred, params.mosqueId, headers['idempotency-key'], body);
  }
}
