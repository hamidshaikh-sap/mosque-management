import { Controller } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { NetworkService } from './network.service.js';
import { SiteService } from './site.service.js';

@Controller()
export class RegistryController {
  constructor(
    private readonly network: NetworkService,
    private readonly sites: SiteService,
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
    return this.sites.inviteOperatorAdmin(cred, params.orgId, body);
  }
  @Endpoint(routes.inviteSiteAdmin)
  inviteSiteAdmin(
    @Cred() cred: Credential,
    @Input(routes.inviteSiteAdmin) { params, body }: InputOf<typeof routes.inviteSiteAdmin>,
  ) {
    return this.sites.inviteSiteAdmin(cred, params.orgId, params.mosqueId, body);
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
  @Endpoint(routes.listGrants)
  listGrants(
    @Cred() cred: Credential,
    @Input(routes.listGrants) { params }: InputOf<typeof routes.listGrants>,
  ) {
    return this.sites.grants(cred, params.mosqueId);
  }
  @Endpoint(routes.invite)
  invite(
    @Cred() cred: Credential,
    @Input(routes.invite) { params, body }: InputOf<typeof routes.invite>,
  ) {
    return this.sites.invite(cred, params.mosqueId, body);
  }
  @Endpoint(routes.revokeGrant)
  revokeGrant(
    @Cred() cred: Credential,
    @Input(routes.revokeGrant) { params }: InputOf<typeof routes.revokeGrant>,
  ) {
    return this.sites.revoke(cred, params.mosqueId, params.grantId);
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
