import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import type { TelemetryParts } from './index.js';

/** Keeps in memory exactly what would have been sent to a collector. */
export function collect() {
  const spanExporter = new InMemorySpanExporter();
  const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const reader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 3_600_000,
  });
  return {
    parts: {
      spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
      readers: [reader],
      traceShare: 1,
    } satisfies TelemetryParts,
    async read() {
      metricExporter.reset();
      await reader.forceFlush();
      return {
        spans: spanExporter.getFinishedSpans().map((s) => ({
          name: s.name,
          traceId: s.spanContext().traceId,
          spanId: s.spanContext().spanId,
          parentId: s.parentSpanContext?.spanId,
          attributes: s.attributes,
          status: s.status,
          events: s.events,
          resource: s.resource.attributes,
        })),
        metrics: metricExporter.getMetrics().flatMap((r) =>
          r.scopeMetrics.flatMap((scope) =>
            scope.metrics.flatMap((m) =>
              m.dataPoints.map((p) => ({
                name: m.descriptor.name,
                labels: p.attributes,
                value: p.value,
              })),
            ),
          ),
        ),
      };
    },
  };
}
