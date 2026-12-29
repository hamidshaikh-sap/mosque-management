// Friday load, for k6. The forecast is a working guess until a mosque counts real visitors:
// change the numbers here and run it again. See docs/runbooks/rehearsal.md.
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

const FORECAST = {
  sites: 3,
  phonesPerSite: 500, // open the page in the busiest ten minutes
  staySeconds: 120, // and keep it open this long
  screensPerSite: 3,
  onMosqueWifi: 0.4, // share one address
};
const TIMES = Number(__ENV.TIMES || 2); // twice the forecast
const DURATION = __ENV.DURATION || '15m';
const BASE = __ENV.BASE || 'http://127.0.0.1:8090';
const HOST = __ENV.PUBLIC_HOST || 'times.example.org';
// Only two of the three fictional sites have times, so they carry the load of all three.
const SITES = ['example-north', 'example-central'];
const opensPerSecond = (FORECAST.sites * FORECAST.phonesPerSite * TIMES) / 600;
const phones = Math.ceil(opensPerSecond * (FORECAST.staySeconds + 15));

const limits = {};
for (const site of SITES) {
  limits[`http_req_failed{site:${site}}`] = ['rate<0.01'];
  limits[`http_req_duration{site:${site},kind:api}`] = ['p(95)<500'];
  limits[`http_req_duration{site:${site},kind:page}`] = ['p(95)<1500'];
}
export const options = {
  discardResponseBodies: false,
  thresholds: { ...limits, checks: ['rate>0.99'], dropped_iterations: ['count<1'] },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  scenarios:
    __ENV.MODE === 'ceiling'
      ? {
          // Climb until something gives. This looks for the limit; it is not a pass or fail.
          climb: {
            executor: 'ramping-arrival-rate',
            exec: 'open',
            startRate: 5,
            preAllocatedVUs: 200,
            maxVUs: 800,
            stages: [{ target: Number(__ENV.TOP || 100), duration: DURATION }],
          },
        }
      : {
          phones: {
            executor: 'constant-arrival-rate',
            exec: 'phone',
            rate: Math.round(opensPerSecond * 60),
            timeUnit: '1m',
            duration: DURATION,
            preAllocatedVUs: phones,
            maxVUs: phones * 2,
            gracefulStop: '5s',
          },
          screens: {
            executor: 'constant-vus',
            exec: 'screen',
            vus: FORECAST.sites * FORECAST.screensPerSite * TIMES,
            duration: DURATION,
            gracefulStop: '5s',
          },
          search: {
            executor: 'constant-arrival-rate',
            exec: 'search',
            rate: Math.max(1, Math.round(opensPerSecond / 5)),
            duration: DURATION,
            preAllocatedVUs: 10,
            maxVUs: 50,
          },
        },
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const ownAddress = () => `10.${exec.vu.idInTest % 250}.${exec.vu.iterationInScenario % 250}.7`;
const address = (site) =>
  Math.random() < FORECAST.onMosqueWifi ? `192.0.2.${SITES.indexOf(site) + 1}` : ownAddress();
// k6 cannot work out a date in London by itself.
const TODAY = __ENV.TODAY;
if (!/^\d{4}-\d\d-\d\d$/.test(TODAY)) throw new Error('Pass the mosque date as TODAY.');

function get(path, kind, site, from, extra = {}) {
  return http.get(`${BASE}${path}`, {
    headers: { Host: HOST, 'X-Test-Phone': from, 'Accept-Encoding': 'gzip', ...extra },
    tags: { kind, site, name: kind },
    responseCallback: http.expectedStatuses(200, 304),
  });
}

function page(site, path, from) {
  const answer = get(path, 'page', site, from);
  check(answer, { 'the page shows times': (r) => r.status === 200 && /\d\d:\d\d/.test(r.body) });
  return answer;
}

/** The first visit also fetches styles, scripts and fonts. */
function files(answer, site, from) {
  const found = new Set(String(answer.body).match(/\/_next\/static\/[^"'\\)]+/g) || []);
  http.batch(
    [...found].map((path) => ({
      method: 'GET',
      url: `${BASE}${path}`,
      params: {
        headers: { Host: HOST, 'X-Test-Phone': from, 'Accept-Encoding': 'gzip' },
        tags: { kind: 'file', site, name: 'file' },
      },
    })),
  );
}

function follow(site, from, checks) {
  const seen = {};
  for (let i = 0; i < checks; i++) {
    sleep(30);
    for (const path of [`/days/${TODAY}`, '/notices?language=en']) {
      const known = seen[path] ? { 'If-None-Match': seen[path] } : {};
      const answer = get(`/v1/public/mosques/${site}${path}`, 'api', site, from, known);
      if (answer.headers.Etag) seen[path] = answer.headers.Etag;
    }
  }
}

export function phone() {
  const site = pick(SITES);
  const from = address(site);
  files(page(site, `/m/${site}`, from), site, from);
  follow(site, from, FORECAST.staySeconds / 30);
}
export function screen() {
  const site = SITES[exec.vu.idInTest % SITES.length];
  const from = `192.0.2.${SITES.indexOf(site) + 1}`;
  if (exec.vu.iterationInScenario === 0) files(page(site, `/m/${site}/display`, from), site, from);
  follow(site, from, 1);
}
export function search() {
  const site = pick(SITES);
  get(
    `/v1/public/mosques?q=${pick(['north', 'central', 'example', 'AB1'])}`,
    'api',
    site,
    ownAddress(),
  );
}
/** Pages only, as fast as asked. */
export function open() {
  const site = pick(SITES);
  page(site, `/m/${site}`, ownAddress());
}
