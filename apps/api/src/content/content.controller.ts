import { Controller } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { ContentService } from './content.service.js';

@Controller()
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Endpoint(routes.listNotices)
  list(
    @Cred() cred: Credential,
    @Input(routes.listNotices) { params, query }: InputOf<typeof routes.listNotices>,
  ) {
    return this.content.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.createNotice)
  create(
    @Cred() cred: Credential,
    @Input(routes.createNotice) { params, headers, body }: InputOf<typeof routes.createNotice>,
  ) {
    return this.content.create(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.putTranslation)
  putText(
    @Cred() cred: Credential,
    @Input(routes.putTranslation) { params, body }: InputOf<typeof routes.putTranslation>,
  ) {
    return this.content.putText(cred, params.mosqueId, params.noticeId, params.language, body);
  }
  @Endpoint(routes.approveNotice)
  approve(
    @Cred() cred: Credential,
    @Input(routes.approveNotice) { params, body }: InputOf<typeof routes.approveNotice>,
  ) {
    const { mosqueId, noticeId, language } = params;
    return this.content.approve(cred, mosqueId, noticeId, language, body.version);
  }
  @Endpoint(routes.withdrawNotice)
  withdraw(
    @Cred() cred: Credential,
    @Input(routes.withdrawNotice) { params }: InputOf<typeof routes.withdrawNotice>,
  ) {
    return this.content.withdraw(cred, params.mosqueId, params.noticeId);
  }
}
