import type { AssistantTopic } from '@mosque/domain';

/** What a language model is given: the topic, the language, and facts that are already public. */
export interface WordingRequest {
  topic: AssistantTopic;
  language: string;
  /** Plain lines, one for each fact. The visitor's own question is never among them. */
  facts: string[];
}

/**
 * The only thing a model may do here is put published facts into words. It never chooses what
 * is said, never sees a question or a person, and is never asked for a time, a date or a ruling.
 * Whatever it returns is checked by `wordingHolds` before anybody reads it.
 */
export interface WordingProvider {
  readonly name: string;
  word(request: WordingRequest, signal: AbortSignal): Promise<string | null>;
}

/** No model. The page says the facts in its own reviewed words. */
export class NoWording implements WordingProvider {
  readonly name = 'none';
  word(): Promise<string | null> {
    return Promise.resolve(null);
  }
}

/** A stand-in for tests and local work: it repeats the facts, so it can never add one. */
export class EchoWording implements WordingProvider {
  readonly name = 'echo';
  word({ facts }: WordingRequest): Promise<string | null> {
    return Promise.resolve(facts.length ? facts.join(' ') : null);
  }
}

export const WORDING = Symbol('WORDING');

export function wordingFor(choice: 'none' | 'echo'): WordingProvider {
  return choice === 'echo' ? new EchoWording() : new NoWording();
}
