import { request } from 'node:http';
import { request as secure } from 'node:https';

export interface Answer {
  status: number;
  headers: Record<string, string>;
  text: string;
  /** The caller states the shape it expects from its own service. */
  json: <T>() => T;
}

/** One web request. `via` reaches a site by another address, before its name points anywhere. */
export function ask(
  origin: string,
  path: string,
  o: { via?: string | undefined; method?: string; headers?: object; body?: unknown } = {},
): Promise<Answer> {
  const target = new URL(path, o.via ?? origin);
  const body = o.body === undefined ? undefined : JSON.stringify(o.body);
  return new Promise((done, fail) => {
    const call = (target.protocol === 'https:' ? secure : request)(
      target,
      {
        method: o.method ?? 'GET',
        headers: {
          host: new URL(origin).host,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...o.headers,
        },
        timeout: 15_000,
      },
      (response) => {
        const parts: Buffer[] = [];
        response.on('data', (d: Buffer) => parts.push(d));
        response.on('error', fail);
        response.on('end', () => {
          const text = Buffer.concat(parts).toString('utf8');
          done({
            status: response.statusCode ?? 0,
            headers: Object.fromEntries(
              Object.entries(response.headers).map(([k, v]) => [k, String(v)]),
            ),
            text,
            json: <T>() => JSON.parse(text) as T,
          });
        });
      },
    );
    call.on('timeout', () => call.destroy(new Error(`${path} did not answer in 15 seconds`)));
    call.on('error', fail);
    call.end(body);
  });
}
