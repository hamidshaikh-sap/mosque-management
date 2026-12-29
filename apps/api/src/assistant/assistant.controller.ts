import { Controller, Header } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { AssistantService } from './assistant.service.js';

/** Public, without a session. Answers move with the clock and repeat a question, so none is stored. */
@Controller()
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Endpoint(routes.askAssistant)
  @Header('cache-control', 'no-store')
  ask(@Input(routes.askAssistant) { params, body }: InputOf<typeof routes.askAssistant>) {
    return this.assistant.ask(params.slug, body.question, body.language);
  }
}
