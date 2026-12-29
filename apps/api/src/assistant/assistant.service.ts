import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { AssistantAnswer, AssistantFact, ASSISTANT_PAGES } from '@mosque/contracts';
import { Database, type Module } from '@mosque/db';
import { CONFIG, type Config } from '../config.js';
import {
  addDays,
  HANDED_OVER,
  isFriday,
  localDateAt,
  nextCongregation,
  understand,
  wordingHolds,
  type AssistantTopic,
  type ResolvedDay,
} from '@mosque/domain';
import { EventsService } from '../content/events.service.js';
import { GivingService } from '../finance/giving.service.js';
import { ApiProblem, notFound } from '../http/problem.js';
import type { Language } from '../participation/shared.js';
import { PublicService } from '../public/public.service.js';
import { WORDING, type WordingProvider } from './wording.js';

type Answer = z.output<typeof AssistantAnswer>;
type Fact = z.output<typeof AssistantFact>;
type Page = (typeof ASSISTANT_PAGES)[number];
type Site = Awaited<ReturnType<PublicService['site']>>;

/** Where each topic is answered in full, and the service that page needs switched on. */
const PAGES: Record<AssistantTopic, { page: Page; needs?: Module } | null> = {
  ruling: { page: 'contact' },
  urgent: { page: 'help', needs: 'care' },
  occasion: { page: 'today' },
  friday: { page: 'today' },
  next_prayer: { page: 'today' },
  food: { page: 'events' },
  giving: { page: 'give', needs: 'finance' },
  appointments: { page: 'appointments', needs: 'operations' },
  classes: { page: 'classes', needs: 'education' },
  volunteer: { page: 'volunteer', needs: 'community' },
  events: { page: 'events' },
  notices: { page: 'today' },
  visit: { page: 'visit' },
  contact: { page: 'contact' },
  help: { page: 'help', needs: 'care' },
};
const MOST_EVENTS = 5;
const MOST_NOTICES = 5;
/** A model that has not answered by then is not waited for. The facts are shown instead. */
const WORDING_MS = 3000;

/**
 * Answers a visitor from what one mosque published, following the Mizan Mind loop. It reads
 * through the same services as the public pages, so it can see nothing they cannot. It writes
 * nothing, and the question is neither kept nor logged nor given to a model.
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly database: Database,
    private readonly pages: PublicService,
    private readonly events: EventsService,
    private readonly giving: GivingService,
    @Inject(WORDING) private readonly wording: WordingProvider,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async ask(slug: string, question: string, language: Language): Promise<Answer> {
    if (this.config.ASSISTANT !== 'on') throw notFound('The assistant');
    // 1. Aim: one mosque, one question, answered from its published copies only.
    const site = await this.pages.site(slug);
    // 2. Understand.
    const topic = understand(question);
    const target = topic ? PAGES[topic] : null;
    const page =
      target && (!target.needs || site.services.includes(target.needs)) ? target.page : null;
    const base = { topic, page, phone: site.phone, wording: null };
    if (!topic) return { ...base, outcome: 'not_understood', facts: [], checkedAt: this.at() };
    // A ruling or an emergency is never answered from data, however well it would match.
    if (HANDED_OVER.has(topic))
      return { ...base, outcome: 'handed_over', facts: [], checkedAt: this.at() };

    // 3. Verify: read what is published now. Nothing is worked out.
    const facts = (await this.factsFor(topic, site, language)).slice(0, 10);
    // 4–5. Weigh and decide: say what was found, or say that nothing was published.
    const pointsOnly = ['appointments', 'classes', 'volunteer', 'help'].includes(topic);
    const outcome = facts.length || (pointsOnly && page) ? 'answered' : 'nothing_published';
    // 6–7. Act and review: only wording that adds no number survives.
    const wording = outcome === 'answered' ? await this.word(topic, language, facts) : null;
    return { ...base, outcome, facts, wording, checkedAt: this.at() };
  }

  private at() {
    return this.database.now().toISOString();
  }

  private async factsFor(topic: AssistantTopic, site: Site, language: Language): Promise<Fact[]> {
    const today = localDateAt(this.database.now().getTime(), site.zone);
    switch (topic) {
      case 'next_prayer': {
        const days = await this.days(site.slug, [today, addDays(today, 1)]);
        const congregation = nextCongregation(days, this.database.now().getTime(), site.zone);
        // The reason a time is missing is itself a fact the page must show.
        return [{ kind: 'congregation', congregation }];
      }
      case 'friday': {
        const date = nextFriday(today);
        const [day] = await this.days(site.slug, [date]);
        const slots = (day?.slots ?? [])
          .filter((s) => s.kind === 'jumuah' && !s.notHeld)
          .map((s) => ({ ...s, date }));
        return slots.length ? [{ kind: 'friday', date, slots }] : [];
      }
      case 'occasion': {
        const days = await this.days(site.slug, [today, addDays(today, 1)]);
        return days
          .filter((d) => d.occasion || d.hijriLabel)
          .map((d) => ({
            kind: 'occasion',
            date: d.date,
            occasion: d.occasion,
            hijriLabel: d.hijriLabel,
          }));
      }
      case 'events':
      case 'food': {
        const { items } = await this.events.coming(site.slug, language, { limit: 50 });
        return items
          .filter((e) => !e.cancelled && (topic === 'events' || e.kind === 'food'))
          .slice(0, MOST_EVENTS)
          .map((e) => ({
            kind: 'event',
            dateId: e.id,
            eventKind: e.kind,
            title: e.title,
            venue: e.venue,
            date: e.date,
            startsAt: e.startsAt,
            endsAt: e.endsAt,
            cancelled: e.cancelled,
          }));
      }
      case 'notices': {
        const { items } = await this.pages.notices(site.slug, language);
        return items
          .slice(0, MOST_NOTICES)
          .map((n) => ({ kind: 'notice', id: n.id, title: n.title, urgent: n.urgent }));
      }
      case 'giving': {
        if (!site.services.includes('finance')) return [];
        const { charity, campaigns } = await this.giving.giving(site.slug);
        if (!charity) return [];
        return campaigns.map((c) => ({
          kind: 'campaign',
          id: c.id,
          title: c.title,
          closesAt: c.closesAt,
        }));
      }
      case 'visit':
      case 'contact':
        return [
          {
            kind: 'place',
            address: site.address,
            phone: site.phone,
            facilities: site.facilities,
            visit: site.visit,
          },
        ];
      default:
        return [];
    }
  }

  /** Approved days only. A day that is missing, withdrawn or out of date is simply absent. */
  private async days(slug: string, dates: string[]): Promise<ResolvedDay[]> {
    const found = await Promise.all(
      dates.map((date) =>
        this.pages.day(slug, date).then(
          (d) => d.day,
          (e: unknown) => {
            if (e instanceof ApiProblem && (e.status === 404 || e.status === 410)) return null;
            throw e;
          },
        ),
      ),
    );
    return found.filter((d): d is ResolvedDay => d !== null);
  }

  private async word(topic: AssistantTopic, language: Language, facts: Fact[]) {
    const lines = facts.map(lineOf);
    try {
      const said = await this.wording.word(
        { topic, language, facts: lines },
        AbortSignal.timeout(WORDING_MS),
      );
      return said !== null && wordingHolds(said, lines) ? said.trim() : null;
    } catch {
      // A model that fails or is slow changes nothing: the page says the facts itself.
      return null;
    }
  }
}

/** Today when it is a Friday, otherwise the coming one. */
function nextFriday(today: string): string {
  let date = today;
  while (!isFriday(date)) date = addDays(date, 1);
  return date;
}

/** One fact as a plain line, for a model to put into words and for the review to check. */
function lineOf(fact: Fact): string {
  switch (fact.kind) {
    case 'congregation': {
      const next = fact.congregation.next;
      return next?.congregation
        ? `Next congregation: ${next.kind} at ${next.congregation.local} on ${next.date}.`
        : 'No approved time can be shown for the next congregation.';
    }
    case 'friday':
      return fact.slots
        .map(
          (s) =>
            `Jumuah ${s.seq} on ${fact.date}: khutbah ${s.khutbah?.local ?? 'not confirmed'}, congregation ${s.congregation?.local ?? 'not confirmed'}.`,
        )
        .join(' ');
    case 'occasion':
      return `${fact.date}: ${fact.occasion ?? ''} ${fact.hijriLabel ?? ''}`.trim();
    case 'event':
      return `${fact.title} on ${fact.date}, ${fact.venue}.`;
    case 'notice':
      return `Notice: ${fact.title}.`;
    case 'campaign':
      return `Campaign: ${fact.title}.`;
    case 'place':
      return `Address: ${fact.address}. Phone: ${fact.phone}.`;
  }
}
