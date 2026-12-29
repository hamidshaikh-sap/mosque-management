import { Controller, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { routes } from '@mosque/contracts';
import { conditional } from '../http/conditional.js';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { PublicService } from './public.service.js';

/** Pages anyone can read. No session is looked at here. */
@Controller()
export class PublicController {
  constructor(private readonly pages: PublicService) {}

  @Endpoint(routes.findMosques)
  async find(
    @Input(routes.findMosques) { query }: InputOf<typeof routes.findMosques>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    // The answer moves with the clock and can hold a searched district, so nothing keeps it.
    void reply.header('cache-control', 'no-store');
    return this.pages.find(query);
  }
  @Endpoint(routes.getMosque)
  async site(
    @Input(routes.getMosque) { params }: InputOf<typeof routes.getMosque>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return conditional(request, reply, await this.pages.site(params.slug));
  }
  @Endpoint(routes.getPublicLogo)
  async logo(
    @Input(routes.getPublicLogo) { params }: InputOf<typeof routes.getPublicLogo>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const found = await this.pages.logo(params.slug);
    const etag = `"logo-${found.version}"`;
    // A page names the logo with its version, so a day is safe; a new logo has a new address.
    void reply
      .header('etag', etag)
      .header('cache-control', 'public, max-age=86400')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .type(found.mediaType);
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return found.image;
  }
  @Endpoint(routes.getPublicDay)
  async day(
    @Input(routes.getPublicDay) { params }: InputOf<typeof routes.getPublicDay>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return conditional(request, reply, await this.pages.day(params.slug, params.date));
  }
  @Endpoint(routes.getNotices)
  async notices(
    @Input(routes.getNotices) { params, query }: InputOf<typeof routes.getNotices>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return conditional(request, reply, await this.pages.notices(params.slug, query.language));
  }
}
