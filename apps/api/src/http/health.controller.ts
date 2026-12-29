import { Controller, Get } from '@nestjs/common';
import { Database } from '@mosque/db';
import { ApiProblem } from './problem.js';

@Controller()
export class HealthController {
  constructor(private readonly database: Database) {}

  /** The process is running. */
  @Get('healthz')
  live() {
    return { ok: true };
  }

  /** The process can serve requests. A load balancer removes it while this fails. */
  @Get('readyz')
  async ready() {
    try {
      await this.database.ping();
    } catch {
      throw new ApiProblem(503, 'not_ready', 'The database is not reachable.');
    }
    return { ok: true };
  }
}
