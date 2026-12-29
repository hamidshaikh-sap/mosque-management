import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { startTelemetry, Telemetry } from '../src/index.js';
import { collect } from '../src/testing.js';

afterEach(() => vi.unstubAllEnvs());

it('says that work failed, but not why', async () => {
  const box = collect();
  const t = new Telemetry('test', box.parts);
  const broken = new Error('row for someone@example.org is locked');
  await expect(t.time('job.duration', { queue: 'q' }, () => Promise.reject(broken))).rejects.toBe(
    broken,
  );
  const { spans, metrics } = await box.read();
  expect(spans).toMatchObject([
    { name: 'job', attributes: { queue: 'q', outcome: 'failed' }, events: [], status: { code: 2 } },
  ]);
  expect(metrics).toMatchObject([{ name: 'job.duration', labels: { outcome: 'failed' } }]);
  expect(JSON.stringify({ spans, metrics })).not.toContain('example.org');
  await t.stop();
});

it('keeps the other numbers when one cannot be read', async () => {
  const box = collect();
  const t = new Telemetry('test', box.parts);
  let down = false;
  t.watch('event.oldest_waiting', () =>
    down ? Promise.reject(new Error('x')) : Promise.resolve(0),
  );
  t.count('timetable.gap');
  expect((await box.read()).metrics.map((m) => m.name).sort()).toEqual([
    'event.oldest_waiting',
    'timetable.gap',
  ]);
  down = true;
  expect((await box.read()).metrics.map((m) => m.name)).toContain('timetable.gap');
  await t.stop();
});

it('sends nothing anywhere until a collector is named, then sends to that one', async () => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.url ?? '');
    request.resume();
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const use = async (env: Record<string, string>) => {
    const t = startTelemetry('test', env);
    await t.time('job.duration', {}, () => Promise.resolve());
    await t.stop();
  };
  await use({});
  expect(seen).toEqual([]);
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', endpoint);
  await use({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, TRACE_SHARE: '1' });
  expect(seen.sort()).toEqual(['/v1/metrics', '/v1/traces']);
  await new Promise((done) => server.close(done));
});

it.each(['2', '-1', 'all'])('refuses a trace share of %s', (TRACE_SHARE) => {
  expect(() =>
    startTelemetry('test', { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1', TRACE_SHARE }),
  ).toThrow(/TRACE_SHARE/);
});
