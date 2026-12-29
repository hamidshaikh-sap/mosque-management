import {
  context,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Histogram,
  type Meter,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  MeterProvider,
  PeriodicExportingMetricReader,
  type IMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  TracerProvider,
  TraceIdRatioBasedSampler,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';

/**
 * Everything that may be measured. The list is closed on purpose: there is no label for an address,
 * a search, a name, a mosque or an error message, so none can be sent by accident. Nothing here
 * patches other libraries, because their automatic traces copy addresses and query text.
 */
export type Labels = Partial<
  Record<'method' | 'route' | 'status' | 'door' | 'outcome' | 'queue' | 'topic', string | number>
>;
export type Timed = 'http.server.request.duration' | 'db.transaction.duration' | 'job.duration';
export type Counted = 'message.settled' | 'timetable.gap' | 'money.settled';
export type Gauged = 'event.oldest_waiting';

export interface TelemetryParts {
  spanProcessors?: SpanProcessor[];
  readers?: IMetricReader[];
  /** Share of requests that are traced, 0 to 1. Measurements always cover all of them. */
  traceShare?: number;
}

/** Seconds. Finer around the 500 ms target for the public API. */
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 10, 30];

export class Telemetry {
  private readonly tracer: Tracer;
  private readonly meter: Meter;
  private readonly tracers: TracerProvider;
  private readonly meters: MeterProvider;
  private readonly clocks = new Map<Timed, Histogram>();

  constructor(service: string, parts: TelemetryParts = {}) {
    // Safe to repeat: the first one stays.
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    const resource = resourceFromAttributes({ 'service.name': service });
    this.tracers = new TracerProvider({
      resource,
      spanProcessors: parts.spanProcessors ?? [],
      sampler: new TraceIdRatioBasedSampler(parts.traceShare ?? 1),
    });
    this.meters = new MeterProvider({ resource, readers: parts.readers ?? [] });
    this.tracer = this.tracers.getTracer(service);
    this.meter = this.meters.getMeter(service);
  }

  private clock(name: Timed): Histogram {
    const found =
      this.clocks.get(name) ??
      this.meter.createHistogram(name, {
        unit: 's',
        advice: { explicitBucketBoundaries: BUCKETS },
      });
    this.clocks.set(name, found);
    return found;
  }

  /**
   * One web request. A trace always starts here: a caller's own trace header is ignored, because
   * anyone can send one. `requestId` is random and links the trace to the log and the audit record.
   */
  request(requestId: string) {
    const span = this.tracer.startSpan(
      'request',
      { kind: SpanKind.SERVER, attributes: { 'request.id': requestId } },
      ROOT_CONTEXT,
    );
    return {
      /** Run the rest of the request inside this trace. */
      enter: (next: () => void) => context.with(trace.setSpan(ROOT_CONTEXT, span), next),
      end: (labels: { method: string; route: string; status: number }, seconds: number) => {
        span.updateName(`${labels.method} ${labels.route}`);
        this.finish(span, labels, labels.status >= 500);
        this.clock('http.server.request.duration').record(seconds, labels);
      },
    };
  }

  /** Time one piece of work. It fails with the same error; the trace says only that it failed. */
  async time<T>(name: Timed, labels: Labels, work: () => Promise<T>): Promise<T> {
    const span = this.tracer.startSpan(name.replace('.duration', ''));
    const from = performance.now();
    let outcome = 'failed';
    try {
      const result = await context.with(trace.setSpan(context.active(), span), work);
      outcome = 'ok';
      return result;
    } finally {
      const all = { ...labels, outcome };
      this.finish(span, all, outcome === 'failed');
      this.clock(name).record((performance.now() - from) / 1000, all);
    }
  }

  private finish(span: Span, labels: Labels, failed: boolean) {
    span.setAttributes(labels);
    if (failed) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
  }

  count(name: Counted, labels: Labels = {}, by = 1): void {
    this.meter.createCounter(name).add(by, labels);
  }

  /** Read a number each time measurements are sent. */
  watch(name: Gauged, read: () => Promise<number>): void {
    this.meter.createObservableGauge(name, { unit: 's' }).addCallback(async (result) => {
      // A gap in this line is itself a signal. A failed read must not stop the other numbers.
      const value = await read().catch(() => null);
      if (value !== null) result.observe(value);
    });
  }

  async stop(): Promise<void> {
    await Promise.allSettled([this.tracers.shutdown(), this.meters.shutdown()]);
  }
}

/**
 * Send to a collector when `OTEL_EXPORTER_OTLP_ENDPOINT` names one, and measure nothing otherwise.
 * The exporters read that variable and `OTEL_EXPORTER_OTLP_HEADERS` themselves.
 */
export function startTelemetry(
  service: string,
  env: Record<string, string | undefined>,
): Telemetry {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return new Telemetry(service, { traceShare: 0 });
  const share = Number(env.TRACE_SHARE ?? '0.1');
  if (!(share >= 0 && share <= 1)) throw new Error('TRACE_SHARE must be from 0 to 1.');
  return new Telemetry(service, {
    traceShare: share,
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
    readers: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
  });
}
