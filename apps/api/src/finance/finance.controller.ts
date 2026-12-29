import { Controller, Header, Req, type RawBodyRequest } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { ApiProblem } from '../http/problem.js';
import { Cred } from '../http/session.js';
import { BookService } from './book.service.js';
import { ClaimsService } from './claims.service.js';
import { GivingService } from './giving.service.js';
import { SetupService } from './setup.service.js';
import { StatementsService } from './statements.service.js';

@Controller()
export class FinanceController {
  constructor(
    private readonly giving: GivingService,
    private readonly setup: SetupService,
    private readonly book: BookService,
    private readonly claims: ClaimsService,
    private readonly statements: StatementsService,
  ) {}

  @Endpoint(routes.getGiving)
  @Header('cache-control', 'no-store')
  getGiving(@Input(routes.getGiving) { params }: InputOf<typeof routes.getGiving>) {
    return this.giving.giving(params.slug);
  }

  @Endpoint(routes.startGift)
  @Header('cache-control', 'no-store')
  startGift(@Input(routes.startGift) { params, headers, body }: InputOf<typeof routes.startGift>) {
    return this.giving.start(params.slug, headers['idempotency-key'], body);
  }

  @Endpoint(routes.findGift)
  @Header('cache-control', 'no-store')
  findGift(@Input(routes.findGift) { params, body }: InputOf<typeof routes.findGift>) {
    return this.giving.find(params.slug, body.reference);
  }

  /** The signature covers the exact bytes that arrived, so nothing else about the body is read. */
  @Endpoint(routes.receivePayment)
  receivePayment(
    @Req() request: RawBodyRequest<FastifyRequest>,
    @Input(routes.receivePayment)
    { params, headers }: InputOf<typeof routes.receivePayment>,
  ) {
    if (!request.rawBody) throw new ApiProblem(400, 'not_signed', 'This message is empty.');
    return this.giving.receive(params.account, request.rawBody, headers['stripe-signature']);
  }

  @Endpoint(routes.getFinance)
  getFinance(
    @Cred() cred: Credential,
    @Input(routes.getFinance) { params }: InputOf<typeof routes.getFinance>,
  ) {
    return this.setup.overview(cred, params.mosqueId);
  }

  @Endpoint(routes.decideMoney)
  decideMoney(
    @Cred() cred: Credential,
    @Input(routes.decideMoney) { params, body }: InputOf<typeof routes.decideMoney>,
  ) {
    return this.setup.decide(cred, params.mosqueId, body);
  }

  @Endpoint(routes.listCharities)
  listCharities(
    @Cred() cred: Credential,
    @Input(routes.listCharities) { params, query }: InputOf<typeof routes.listCharities>,
  ) {
    return this.setup.charities(cred, params.mosqueId, query);
  }

  @Endpoint(routes.prepareCharity)
  prepareCharity(
    @Cred() cred: Credential,
    @Input(routes.prepareCharity) { params, headers, body }: InputOf<typeof routes.prepareCharity>,
  ) {
    return this.setup.prepareCharity(cred, params.mosqueId, headers['idempotency-key'], body);
  }

  @Endpoint(routes.listFunds)
  listFunds(
    @Cred() cred: Credential,
    @Input(routes.listFunds) { params, query }: InputOf<typeof routes.listFunds>,
  ) {
    return this.setup.funds(cred, params.mosqueId, query);
  }

  @Endpoint(routes.prepareFund)
  prepareFund(
    @Cred() cred: Credential,
    @Input(routes.prepareFund) { params, headers, body }: InputOf<typeof routes.prepareFund>,
  ) {
    return this.setup.prepareFund(cred, params.mosqueId, headers['idempotency-key'], body);
  }

  @Endpoint(routes.closeFund)
  closeFund(
    @Cred() cred: Credential,
    @Input(routes.closeFund) { params }: InputOf<typeof routes.closeFund>,
  ) {
    return this.setup.closeFund(cred, params.mosqueId, params.fundId);
  }

  @Endpoint(routes.listCampaigns)
  listCampaigns(
    @Cred() cred: Credential,
    @Input(routes.listCampaigns) { params, query }: InputOf<typeof routes.listCampaigns>,
  ) {
    return this.setup.campaigns(cred, params.mosqueId, query);
  }

  @Endpoint(routes.prepareCampaign)
  prepareCampaign(
    @Cred() cred: Credential,
    @Input(routes.prepareCampaign)
    { params, headers, body }: InputOf<typeof routes.prepareCampaign>,
  ) {
    return this.setup.prepareCampaign(cred, params.mosqueId, headers['idempotency-key'], body);
  }

  @Endpoint(routes.stopCampaign)
  stopCampaign(
    @Cred() cred: Credential,
    @Input(routes.stopCampaign) { params }: InputOf<typeof routes.stopCampaign>,
  ) {
    return this.setup.stopCampaign(cred, params.mosqueId, params.campaignId);
  }

  @Endpoint(routes.listMoneyEntries)
  listMoneyEntries(
    @Cred() cred: Credential,
    @Input(routes.listMoneyEntries) { params, query }: InputOf<typeof routes.listMoneyEntries>,
  ) {
    return this.book.entries(cred, params.mosqueId, query);
  }

  @Endpoint(routes.prepareMoneyEntry)
  prepareMoneyEntry(
    @Cred() cred: Credential,
    @Input(routes.prepareMoneyEntry)
    { params, headers, body }: InputOf<typeof routes.prepareMoneyEntry>,
  ) {
    return this.book.prepare(cred, params.mosqueId, headers['idempotency-key'], body);
  }

  @Endpoint(routes.listJournal)
  listJournal(
    @Cred() cred: Credential,
    @Input(routes.listJournal) { params, query }: InputOf<typeof routes.listJournal>,
  ) {
    return this.book.journal(cred, params.mosqueId, query);
  }

  @Endpoint(routes.listDeposits)
  listDeposits(
    @Cred() cred: Credential,
    @Input(routes.listDeposits) { params, query }: InputOf<typeof routes.listDeposits>,
  ) {
    return this.book.deposits(cred, params.mosqueId, query);
  }

  @Endpoint(routes.listPaymentProblems)
  listPaymentProblems(
    @Cred() cred: Credential,
    @Input(routes.listPaymentProblems)
    { params, query }: InputOf<typeof routes.listPaymentProblems>,
  ) {
    return this.book.problems(cred, params.mosqueId, query);
  }

  @Endpoint(routes.explainPaymentProblem)
  explainPaymentProblem(
    @Cred() cred: Credential,
    @Input(routes.explainPaymentProblem)
    { params, body }: InputOf<typeof routes.explainPaymentProblem>,
  ) {
    return this.book.explainProblem(cred, params.mosqueId, params.eventId, body.explanation);
  }

  @Endpoint(routes.getGiftRecord)
  getGiftRecord(
    @Cred() cred: Credential,
    @Input(routes.getGiftRecord) { params }: InputOf<typeof routes.getGiftRecord>,
  ) {
    return this.book.gift(cred, params.mosqueId, params.receiptNo);
  }

  @Endpoint(routes.withdrawGiftAid)
  withdrawGiftAid(
    @Cred() cred: Credential,
    @Input(routes.withdrawGiftAid) { params }: InputOf<typeof routes.withdrawGiftAid>,
  ) {
    return this.book.withdraw(cred, params.mosqueId, params.receiptNo);
  }

  @Endpoint(routes.listClaims)
  listClaims(
    @Cred() cred: Credential,
    @Input(routes.listClaims) { params, query }: InputOf<typeof routes.listClaims>,
  ) {
    return this.claims.list(cred, params.mosqueId, query);
  }

  @Endpoint(routes.prepareClaim)
  prepareClaim(
    @Cred() cred: Credential,
    @Input(routes.prepareClaim) { params, headers }: InputOf<typeof routes.prepareClaim>,
  ) {
    return this.claims.prepare(cred, params.mosqueId, headers['idempotency-key']);
  }

  @Endpoint(routes.getClaimSchedule)
  getClaimSchedule(
    @Cred() cred: Credential,
    @Input(routes.getClaimSchedule) { params }: InputOf<typeof routes.getClaimSchedule>,
  ) {
    return this.claims.schedule(cred, params.mosqueId, params.claimId);
  }

  @Endpoint(routes.markClaim)
  markClaim(
    @Cred() cred: Credential,
    @Input(routes.markClaim) { params, body }: InputOf<typeof routes.markClaim>,
  ) {
    return this.claims.mark(cred, params.mosqueId, params.claimId, body);
  }

  @Endpoint(routes.listStatements)
  listStatements(
    @Cred() cred: Credential,
    @Input(routes.listStatements) { params, query }: InputOf<typeof routes.listStatements>,
  ) {
    return this.statements.list(cred, params.mosqueId, query);
  }

  @Endpoint(routes.enterStatement)
  enterStatement(
    @Cred() cred: Credential,
    @Input(routes.enterStatement) { params, headers, body }: InputOf<typeof routes.enterStatement>,
  ) {
    return this.statements.enter(cred, params.mosqueId, headers['idempotency-key'], body);
  }

  @Endpoint(routes.getStatement)
  getStatement(
    @Cred() cred: Credential,
    @Input(routes.getStatement) { params }: InputOf<typeof routes.getStatement>,
  ) {
    return this.statements.get(cred, params.mosqueId, params.statementId);
  }

  @Endpoint(routes.listStatementLines)
  listStatementLines(
    @Cred() cred: Credential,
    @Input(routes.listStatementLines) { params, query }: InputOf<typeof routes.listStatementLines>,
  ) {
    return this.statements.lines(cred, params.mosqueId, params.statementId, query);
  }

  @Endpoint(routes.answerStatementLine)
  answerStatementLine(
    @Cred() cred: Credential,
    @Input(routes.answerStatementLine) { params, body }: InputOf<typeof routes.answerStatementLine>,
  ) {
    return this.statements.answer(cred, params.mosqueId, params, body);
  }

  @Endpoint(routes.listStatementEntries)
  listStatementEntries(
    @Cred() cred: Credential,
    @Input(routes.listStatementEntries)
    { params, query }: InputOf<typeof routes.listStatementEntries>,
  ) {
    return this.statements.entries(cred, params.mosqueId, params.statementId, query);
  }

  @Endpoint(routes.explainStatementEntry)
  explainStatementEntry(
    @Cred() cred: Credential,
    @Input(routes.explainStatementEntry)
    { params, body }: InputOf<typeof routes.explainStatementEntry>,
  ) {
    return this.statements.explainEntry(cred, params.mosqueId, params, body.explanation);
  }

  @Endpoint(routes.moveStatement)
  moveStatement(
    @Cred() cred: Credential,
    @Input(routes.moveStatement) { params, body }: InputOf<typeof routes.moveStatement>,
  ) {
    return this.statements.move(cred, params.mosqueId, params.statementId, body.to);
  }

  @Endpoint(routes.returnStatement)
  returnStatement(
    @Cred() cred: Credential,
    @Input(routes.returnStatement) { params, body }: InputOf<typeof routes.returnStatement>,
  ) {
    return this.statements.sendBack(cred, params.mosqueId, params.statementId, body.note);
  }
}
