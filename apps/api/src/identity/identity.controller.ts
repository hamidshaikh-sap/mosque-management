import { Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { CONFIG, type Config } from '../config.js';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { COOKIE, cookieName, Cred, LOGIN_COOKIE, originOf, sessionToken } from '../http/session.js';
import { IdentityService } from './identity.service.js';
import { ProviderUnavailable } from './oidc.js';

@Controller()
export class IdentityController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly identity: IdentityService,
  ) {}

  @Endpoint(routes.login)
  async login(
    @Input(routes.login) { query }: InputOf<typeof routes.login>,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    const started = await this.identity
      .begin(request.site, {
        returnTo: query.returnTo,
        stepUp: query.stepUp === '1',
        invitationToken: query.invitation,
      })
      .catch((error: unknown) => {
        if (error instanceof ProviderUnavailable) return null;
        throw error;
      });
    if (!started) {
      request.log.warn({ requestId: request.id }, 'sign-in provider unavailable');
      const origin = originOf(this.config, request.site);
      return reply.redirect(`${origin}/sign-in?problem=unavailable`, 302);
    }
    return reply
      .setCookie(LOGIN_COOKIE, started.id, { ...COOKIE, maxAge: 600 })
      .redirect(started.url, 302);
  }

  @Endpoint(routes.callback)
  async callback(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    const origin = originOf(this.config, request.site);
    const search = request.url.slice(request.url.indexOf('?'));
    void reply.clearCookie(LOGIN_COOKIE, COOKIE).header('cache-control', 'no-store');
    try {
      const done = await this.identity.complete(
        request.site,
        request.cookies[LOGIN_COOKIE],
        search,
        sessionToken(request),
        request.id,
      );
      if (!done) return await reply.redirect(`${origin}/sign-in?problem=expired`, 302);
      void reply.setCookie(cookieName(request.site), done.token, COOKIE);
      const target = new URL(done.returnTo, origin);
      if (done.invited) target.searchParams.set('invitation', done.invited);
      return await reply.redirect(target.href, 302);
    } catch (error) {
      // The provider refused or the answer did not verify. Names only: the URL holds a live code.
      request.log.warn(
        { requestId: request.id, error: error instanceof Error ? error.name : 'unknown' },
        'sign-in failed',
      );
      return reply.redirect(`${origin}/sign-in?problem=failed`, 302);
    }
  }

  @Endpoint(routes.logout)
  async logout(@Cred() credential: Credential, @Res({ passthrough: true }) reply: FastifyReply) {
    const redirectTo = await this.identity.signOut(credential);
    void reply.clearCookie(cookieName(credential.host), COOKIE);
    // The next person on a shared staff computer must find nothing left behind.
    if (credential.host === 'staff') void reply.header('clear-site-data', '"cache", "storage"');
    return { ok: true as const, redirectTo };
  }

  @Endpoint(routes.me)
  me(@Cred() credential: Credential) {
    return this.identity.me(credential);
  }
}
