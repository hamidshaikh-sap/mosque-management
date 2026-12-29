import { Controller, Header } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { CasesService } from './cases.service.js';
import { HelpService } from './help.service.js';
import { ReviewsService } from './reviews.service.js';

@Controller()
export class CareController {
  constructor(
    private readonly help: HelpService,
    private readonly cases: CasesService,
    private readonly reviews: ReviewsService,
  ) {}

  @Endpoint(routes.getHelp)
  @Header('cache-control', 'no-store')
  getHelp(@Input(routes.getHelp) { params }: InputOf<typeof routes.getHelp>) {
    return this.help.hours(params.slug);
  }
  @Endpoint(routes.askForHelp)
  @Header('cache-control', 'no-store')
  askForHelp(
    @Input(routes.askForHelp) { params, headers, body }: InputOf<typeof routes.askForHelp>,
  ) {
    return this.help.ask(params.slug, headers['idempotency-key'], body);
  }
  @Endpoint(routes.followHelp)
  @Header('cache-control', 'no-store')
  followHelp(@Input(routes.followHelp) { params, body }: InputOf<typeof routes.followHelp>) {
    return this.help.follow(params.slug, body.reference);
  }
  @Endpoint(routes.askHelpReview)
  @Header('cache-control', 'no-store')
  askHelpReview(
    @Input(routes.askHelpReview) { params, body }: InputOf<typeof routes.askHelpReview>,
  ) {
    return this.help.askReview(params.slug, body.reference);
  }
  @Endpoint(routes.withdrawHelp)
  @Header('cache-control', 'no-store')
  withdrawHelp(@Input(routes.withdrawHelp) { params, body }: InputOf<typeof routes.withdrawHelp>) {
    return this.help.withdraw(params.slug, body.reference);
  }
  @Endpoint(routes.getHelpService)
  getHelpService(
    @Cred() cred: Credential,
    @Input(routes.getHelpService) { params }: InputOf<typeof routes.getHelpService>,
  ) {
    return this.help.settings(cred, params.mosqueId);
  }
  @Endpoint(routes.saveHelpService)
  saveHelpService(
    @Cred() cred: Credential,
    @Input(routes.saveHelpService) { params, body }: InputOf<typeof routes.saveHelpService>,
  ) {
    return this.help.save(cred, params.mosqueId, body);
  }
  @Endpoint(routes.listHelpRequests)
  listHelpRequests(
    @Cred() cred: Credential,
    @Input(routes.listHelpRequests) { params, query }: InputOf<typeof routes.listHelpRequests>,
  ) {
    return this.help.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.recordHelpRequest)
  recordHelpRequest(
    @Cred() cred: Credential,
    @Input(routes.recordHelpRequest)
    { params, headers, body }: InputOf<typeof routes.recordHelpRequest>,
  ) {
    return this.help.record(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.listCaseworkers)
  listCaseworkers(
    @Cred() cred: Credential,
    @Input(routes.listCaseworkers) { params, query }: InputOf<typeof routes.listCaseworkers>,
  ) {
    return this.help.caseworkers(cred, params.mosqueId, query);
  }
  @Endpoint(routes.giveCase)
  giveCase(
    @Cred() cred: Credential,
    @Input(routes.giveCase) { params, body }: InputOf<typeof routes.giveCase>,
  ) {
    return this.help.give(cred, params.mosqueId, params.requestId, body.personId);
  }
  @Endpoint(routes.recordCaseReview)
  recordCaseReview(
    @Cred() cred: Credential,
    @Input(routes.recordCaseReview) { params }: InputOf<typeof routes.recordCaseReview>,
  ) {
    return this.help.recordReview(cred, params.mosqueId, params.requestId);
  }
  @Endpoint(routes.recordHelpWithdrawal)
  recordHelpWithdrawal(
    @Cred() cred: Credential,
    @Input(routes.recordHelpWithdrawal) { params }: InputOf<typeof routes.recordHelpWithdrawal>,
  ) {
    return this.help.recordWithdrawal(cred, params.mosqueId, params.requestId);
  }
  @Endpoint(routes.listMyCases)
  listMyCases(
    @Cred() cred: Credential,
    @Input(routes.listMyCases) { params, query }: InputOf<typeof routes.listMyCases>,
  ) {
    return this.cases.mine(cred, params.mosqueId, query);
  }
  @Endpoint(routes.getMyCase)
  getMyCase(
    @Cred() cred: Credential,
    @Input(routes.getMyCase) { params }: InputOf<typeof routes.getMyCase>,
  ) {
    return this.cases.open(cred, params.mosqueId, params.requestId);
  }
  @Endpoint(routes.listCaseEntries)
  listCaseEntries(
    @Cred() cred: Credential,
    @Input(routes.listCaseEntries) { params, query }: InputOf<typeof routes.listCaseEntries>,
  ) {
    return this.cases.entries(cred, params.mosqueId, params.requestId, query);
  }
  @Endpoint(routes.addCaseEntry)
  addCaseEntry(
    @Cred() cred: Credential,
    @Input(routes.addCaseEntry) { params, headers, body }: InputOf<typeof routes.addCaseEntry>,
  ) {
    return this.cases.add(
      cred,
      params.mosqueId,
      params.requestId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.decideCase)
  decideCase(
    @Cred() cred: Credential,
    @Input(routes.decideCase) { params, headers, body }: InputOf<typeof routes.decideCase>,
  ) {
    return this.cases.decide(
      cred,
      params.mosqueId,
      params.requestId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.returnCase)
  returnCase(
    @Cred() cred: Credential,
    @Input(routes.returnCase) { params }: InputOf<typeof routes.returnCase>,
  ) {
    return this.cases.giveBack(cred, params.mosqueId, params.requestId);
  }
  @Endpoint(routes.listCaseReviews)
  listCaseReviews(
    @Cred() cred: Credential,
    @Input(routes.listCaseReviews) { params, query }: InputOf<typeof routes.listCaseReviews>,
  ) {
    return this.reviews.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.takeCaseReview)
  takeCaseReview(
    @Cred() cred: Credential,
    @Input(routes.takeCaseReview) { params, body }: InputOf<typeof routes.takeCaseReview>,
  ) {
    return this.reviews.take(cred, params.mosqueId, params.reviewId, body.over);
  }
  @Endpoint(routes.releaseCaseReview)
  releaseCaseReview(
    @Cred() cred: Credential,
    @Input(routes.releaseCaseReview) { params }: InputOf<typeof routes.releaseCaseReview>,
  ) {
    return this.reviews.release(cred, params.mosqueId, params.reviewId);
  }
  @Endpoint(routes.getReviewedCase)
  getReviewedCase(
    @Cred() cred: Credential,
    @Input(routes.getReviewedCase) { params }: InputOf<typeof routes.getReviewedCase>,
  ) {
    return this.reviews.open(cred, params.mosqueId, params.reviewId);
  }
  @Endpoint(routes.listReviewEntries)
  listReviewEntries(
    @Cred() cred: Credential,
    @Input(routes.listReviewEntries) { params, query }: InputOf<typeof routes.listReviewEntries>,
  ) {
    return this.reviews.entries(cred, params.mosqueId, params.reviewId, query);
  }
  @Endpoint(routes.addReviewEntry)
  addReviewEntry(
    @Cred() cred: Credential,
    @Input(routes.addReviewEntry) { params, headers, body }: InputOf<typeof routes.addReviewEntry>,
  ) {
    return this.reviews.add(
      cred,
      params.mosqueId,
      params.reviewId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.finishCaseReview)
  finishCaseReview(
    @Cred() cred: Credential,
    @Input(routes.finishCaseReview)
    { params, headers, body }: InputOf<typeof routes.finishCaseReview>,
  ) {
    return this.reviews.finish(
      cred,
      params.mosqueId,
      params.reviewId,
      headers['idempotency-key'],
      body,
    );
  }
}
