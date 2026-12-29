import { Controller, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { AccessService } from './access.service.js';
import { NetworkService } from './network.service.js';
import { SiteService } from './site.service.js';

@Controller()
export class RegistryController {
  constructor(
    private readonly network: NetworkService,
    private readonly sites: SiteService,
    private readonly access: AccessService,
  ) {}

  @Endpoint(routes.listOperators)
  listOperators(@Cred() cred: Credential) {
    return this.network.list(cred);
  }
  @Endpoint(routes.createOperator)
  createOperator(
    @Cred() cred: Credential,
    @Input(routes.createOperator) { body }: InputOf<typeof routes.createOperator>,
  ) {
    return this.network.createOperator(cred, body);
  }
  @Endpoint(routes.setOperatorStatus)
  setOperatorStatus(
    @Cred() cred: Credential,
    @Input(routes.setOperatorStatus) { params, body }: InputOf<typeof routes.setOperatorStatus>,
  ) {
    return this.network.setOperatorStatus(cred, params.orgId, body.status, body.note);
  }
  @Endpoint(routes.createSite)
  createSite(
    @Cred() cred: Credential,
    @Input(routes.createSite) { params, body }: InputOf<typeof routes.createSite>,
  ) {
    return this.network.createSite(cred, params.orgId, body);
  }
  @Endpoint(routes.setSiteStatus)
  setSiteStatus(
    @Cred() cred: Credential,
    @Input(routes.setSiteStatus) { params, body }: InputOf<typeof routes.setSiteStatus>,
  ) {
    return this.network.setSiteStatus(cred, params.mosqueId, body.status, body.note);
  }
  @Endpoint(routes.inviteOperatorAdmin)
  inviteOperatorAdmin(
    @Cred() cred: Credential,
    @Input(routes.inviteOperatorAdmin) { params, body }: InputOf<typeof routes.inviteOperatorAdmin>,
  ) {
    return this.access.inviteOperatorAdmin(cred, params.orgId, body);
  }
  @Endpoint(routes.inviteSiteAdmin)
  inviteSiteAdmin(
    @Cred() cred: Credential,
    @Input(routes.inviteSiteAdmin) { params, body }: InputOf<typeof routes.inviteSiteAdmin>,
  ) {
    return this.access.inviteSiteAdmin(cred, params.orgId, params.mosqueId, body);
  }

  @Endpoint(routes.getSite)
  getSite(
    @Cred() cred: Credential,
    @Input(routes.getSite) { params }: InputOf<typeof routes.getSite>,
  ) {
    return this.sites.get(cred, params.mosqueId);
  }
  @Endpoint(routes.updateSite)
  updateSite(
    @Cred() cred: Credential,
    @Input(routes.updateSite) { params, body }: InputOf<typeof routes.updateSite>,
  ) {
    return this.sites.update(cred, params.mosqueId, body);
  }
  @Endpoint(routes.getSiteLogo)
  async siteLogo(
    @Cred() cred: Credential,
    @Input(routes.getSiteLogo) { params }: InputOf<typeof routes.getSiteLogo>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const found = await this.sites.logo(cred, params.mosqueId);
    void reply
      .header('content-security-policy', "default-src 'none'; sandbox")
      .type(found.mediaType);
    return found.image;
  }
  @Endpoint(routes.setSiteLogo)
  setSiteLogo(
    @Cred() cred: Credential,
    @Input(routes.setSiteLogo) { params, body }: InputOf<typeof routes.setSiteLogo>,
  ) {
    return this.sites.setLogo(cred, params.mosqueId, body);
  }
  @Endpoint(routes.removeSiteLogo)
  removeSiteLogo(
    @Cred() cred: Credential,
    @Input(routes.removeSiteLogo) { params }: InputOf<typeof routes.removeSiteLogo>,
  ) {
    return this.sites.removeLogo(cred, params.mosqueId);
  }
  @Endpoint(routes.listGrants)
  listGrants(
    @Cred() cred: Credential,
    @Input(routes.listGrants) { params }: InputOf<typeof routes.listGrants>,
  ) {
    return this.access.listAtSite(cred, params.mosqueId);
  }
  @Endpoint(routes.invite)
  invite(
    @Cred() cred: Credential,
    @Input(routes.invite) { params, body }: InputOf<typeof routes.invite>,
  ) {
    return this.access.invite(cred, params.mosqueId, body);
  }
  @Endpoint(routes.revokeGrant)
  revokeGrant(
    @Cred() cred: Credential,
    @Input(routes.revokeGrant) { params }: InputOf<typeof routes.revokeGrant>,
  ) {
    return this.access.revokeAtSite(cred, params.mosqueId, params.grantId);
  }
  @Endpoint(routes.cancelInvitation)
  cancelInvitation(
    @Cred() cred: Credential,
    @Input(routes.cancelInvitation) { params }: InputOf<typeof routes.cancelInvitation>,
  ) {
    return this.access.cancelAtSite(cred, params.mosqueId, params.invitationId);
  }
  @Endpoint(routes.networkAccess)
  networkAccess(
    @Cred() cred: Credential,
    @Input(routes.networkAccess) { params }: InputOf<typeof routes.networkAccess>,
  ) {
    return this.access.listForNetwork(cred, params.orgId);
  }
  @Endpoint(routes.networkRevokeGrant)
  networkRevokeGrant(
    @Cred() cred: Credential,
    @Input(routes.networkRevokeGrant) { params }: InputOf<typeof routes.networkRevokeGrant>,
  ) {
    return this.access.revokeForNetwork(cred, params.orgId, params.grantId);
  }
  @Endpoint(routes.networkCancelInvitation)
  networkCancelInvitation(
    @Cred() cred: Credential,
    @Input(routes.networkCancelInvitation)
    { params }: InputOf<typeof routes.networkCancelInvitation>,
  ) {
    return this.access.cancelForNetwork(cred, params.orgId, params.invitationId);
  }
  @Endpoint(routes.getOperator)
  getOperator(
    @Cred() cred: Credential,
    @Input(routes.getOperator) { params }: InputOf<typeof routes.getOperator>,
  ) {
    return this.access.operator(cred, params.orgId);
  }
  @Endpoint(routes.operatorAccess)
  operatorAccess(
    @Cred() cred: Credential,
    @Input(routes.operatorAccess) { params }: InputOf<typeof routes.operatorAccess>,
  ) {
    return this.access.listForOperator(cred, params.orgId);
  }
  @Endpoint(routes.operatorRevokeGrant)
  operatorRevokeGrant(
    @Cred() cred: Credential,
    @Input(routes.operatorRevokeGrant) { params }: InputOf<typeof routes.operatorRevokeGrant>,
  ) {
    return this.access.revokeForOperator(cred, params.orgId, params.grantId);
  }
  @Endpoint(routes.operatorCancelInvitation)
  operatorCancelInvitation(
    @Cred() cred: Credential,
    @Input(routes.operatorCancelInvitation)
    { params }: InputOf<typeof routes.operatorCancelInvitation>,
  ) {
    return this.access.cancelForOperator(cred, params.orgId, params.invitationId);
  }
  @Endpoint(routes.listAudit)
  listAudit(
    @Cred() cred: Credential,
    @Input(routes.listAudit) { params, query }: InputOf<typeof routes.listAudit>,
  ) {
    return this.sites.audit(cred, params.mosqueId, query);
  }
  @Endpoint(routes.listModules)
  listModules(
    @Cred() cred: Credential,
    @Input(routes.listModules) { params }: InputOf<typeof routes.listModules>,
  ) {
    return this.sites.modules(cred, params.mosqueId);
  }
  @Endpoint(routes.setModule)
  setModule(
    @Cred() cred: Credential,
    @Input(routes.setModule) { params, body }: InputOf<typeof routes.setModule>,
  ) {
    return this.sites.setModule(cred, params.mosqueId, params.module, body);
  }
}
