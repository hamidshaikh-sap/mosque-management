import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import { createApp } from '@mosque/api/app';
import { readConfig } from '@mosque/api/config';
import { createTestDatabase, PEOPLE, seedNetwork } from '@mosque/db/testing';
import { test as base, expect, type Page } from '@playwright/test';
import { exportJWK, generateKeyPair } from 'jose';
import { fill } from '../demonstration/fill.js';
import { ACCOUNTS, answer, METHOD, type Env } from '../demonstration/sign-in.js';
import { freePort, startWeb, watch } from './world.js';

const CODE = 'ABCD-EFGH-JKMN';

/** The public demonstration on this machine: its own sign-in page, the real API and website. */
async function startDemonstration() {
  const [port, apiPort, signInPort] = [await freePort(), await freePort(), await freePort()];
  const publicOrigin = `http://localhost:${port}`;
  const staffOrigin = `http://staff.localhost:${port}`;
  const issuer = `http://localhost:${signInPort}`;
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const env: Env = {
    ACCESS_CODE: CODE,
    CLIENT_ID: 'demonstration',
    CLIENT_SECRET: `s:${randomBytes(24).toString('base64')}`,
    ORIGINS: `${publicOrigin},${staffOrigin}`,
    SIGNING_KEY: JSON.stringify({ ...(await exportJWK(privateKey)), kid: 'one' }),
    SEALING_KEY: randomBytes(32).toString('base64url'),
  };
  // Cloudflare calls `answer` with the same standard objects.
  const signIn = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      const response = await answer(
        new Request(new URL(req.url ?? '/', issuer), {
          method: req.method ?? 'GET',
          headers: Object.entries(req.headers).map(([k, v]): [string, string] => [k, String(v)]),
          ...(parts.length ? { body: Buffer.concat(parts) } : {}),
        }),
        env,
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    })().catch((error: unknown) => res.writeHead(500).end(String(error)));
  }).listen(signInPort, 'localhost');
  await once(signIn, 'listening');

  const t = await createTestDatabase();
  await seedNetwork(t.adminUrl, t.name, issuer, 3);
  await fill(t.admin);
  const app = await createApp(
    readConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PUBLIC_ORIGIN: publicOrigin,
      STAFF_ORIGIN: staffOrigin,
      TRUST_PROXY: '127.0.0.1,::1',
      DATABASE_API_URL: t.url('mosque_api'),
      DATABASE_PUBLIC_URL: t.url('mosque_public'),
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: env.CLIENT_ID,
      OIDC_CLIENT_SECRET: env.CLIENT_SECRET,
      OIDC_MFA_AMR: METHOD,
    }),
  );
  await app.listen(apiPort, '127.0.0.1');
  const web = await startWeb(port, apiPort, false, { DEMONSTRATION: 'true' });
  return {
    publicOrigin,
    staffOrigin,
    issuer,
    env,
    async stop() {
      await web.stop();
      await app.close();
      signIn.close();
      signIn.closeAllConnections();
      await t.drop();
    },
  };
}
const test = base.extend<{ demo: Awaited<ReturnType<typeof startDemonstration>> }>({
  demo: async ({}, use) => {
    const demo = await startDemonstration();
    await use(demo);
    await demo.stop();
  },
});

const strip = (page: Page) => page.getByText('These mosques, people and prayer times are invented');
const enter = async (page: Page, code: string) => {
  await page.getByLabel('Access code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
};

test('a visitor with the code becomes an invented person, and nobody else does', async ({
  demo,
  page,
}) => {
  const faults = watch(page);
  await page.goto(`${demo.staffOrigin}/sign-in`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the access code' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await enter(page, 'ABCD-EFGH-JKMM');
  await expect(page.getByRole('alert')).toContainText('not the access code');
  await enter(page, 'abcd efgh jkmn');
  await expect(page.getByRole('heading', { name: 'Who do you want to be?' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole('button', { name: 'Edris Editor' }).click();
  await expect(page).toHaveURL(`${demo.staffOrigin}/`);
  await expect(page.getByText('Edris Editor').first()).toBeVisible();
  await expect(page.getByText('Example North Mosque').first()).toBeVisible();
  await expect(strip(page)).toBeVisible();

  // Signing out and coming back asks who you are, but not for the code again.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(new RegExp(`^${demo.staffOrigin}/`));
  await page.goto(`${demo.staffOrigin}/sign-in`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Rukhsana Reviewer' }).click();
  await expect(page.getByText('Rukhsana Reviewer').first()).toBeVisible();
  expect(faults).toEqual([]);
});

test('the sign-in page gives nothing to a request that is not from the platform', async ({
  demo,
  request,
}) => {
  const good = new URLSearchParams({
    client_id: demo.env.CLIENT_ID,
    response_type: 'code',
    scope: 'openid',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    redirect_uri: `${demo.staffOrigin}/v1/auth/callback`,
  });
  const ask = (change: Record<string, string>) =>
    request.get(
      `${demo.issuer}/authorize?${new URLSearchParams({ ...Object.fromEntries(good), ...change })}`,
    );
  expect((await ask({})).status()).toBe(200);
  for (const change of [
    { client_id: 'other' },
    { redirect_uri: 'https://elsewhere.example/v1/auth/callback' },
    { redirect_uri: `${demo.staffOrigin}/v1/auth/callback/more` },
    { code_challenge_method: 'plain' },
    { code_challenge: '' },
  ])
    expect((await ask(change)).status(), JSON.stringify(change)).toBe(400);

  const at = `${demo.issuer}/authorize?${good}`;
  const [origin, person] = [demo.issuer, ACCOUNTS[0]?.sub ?? ''];
  // A person without the code, a post from another site, and a cookie that nobody sealed.
  const send = (form: Record<string, string>, headers = {}) =>
    request.post(at, { form, headers: { origin, ...headers }, maxRedirects: 0 });
  expect((await send({ person })).status()).toBe(200);
  expect((await send({ code: CODE }, { origin: 'https://elsewhere.example' })).status()).toBe(403);
  const forged = await send({ person }, { cookie: '__Host-demonstration=a.b.c.d.e' });
  expect(await forged.text()).toContain('Enter the access code');

  const buy = (secret: string) =>
    request.post(`${demo.issuer}/token`, {
      form: { grant_type: 'authorization_code', code: 'a.b.c.d.e' },
      headers: {
        authorization: `Basic ${btoa(`${demo.env.CLIENT_ID}:${encodeURIComponent(secret)}`)}`,
      },
    });
  expect((await buy('wrong')).status()).toBe(401);
  expect((await buy(demo.env.CLIENT_SECRET)).status()).toBe(400);
  const elsewhere = await request.get(
    `${demo.issuer}/sign-out?post_logout_redirect_uri=https://elsewhere.example/`,
    { maxRedirects: 0 },
  );
  expect(elsewhere.status()).toBe(200);
  const keys = await (await request.get(`${demo.issuer}/keys`)).text();
  expect(keys).not.toContain('"d"');
});

test('its people are the seeded people', () => {
  expect(ACCOUNTS.map(({ sub, name }) => ({ sub, name }))).toEqual(
    PEOPLE.map(({ subject, name }) => ({ sub: subject, name })),
  );
});

test('every public view says that it is invented, and the hall screen still fits', async ({
  demo,
  page,
}) => {
  const faults = watch(page);
  const mosque = `${demo.publicOrigin}/m/example-north`;
  for (const path of ['', '/events', '/print', '/display']) {
    const response = await page.goto(mosque + path);
    expect(response?.headers()['x-robots-tag']).toBe('noindex');
    await expect(strip(page)).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  for (const size of [
    { width: 1920, height: 1080 },
    { width: 1080, height: 1920 },
  ]) {
    await page.setViewportSize(size);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight))
      .toBeLessThanOrEqual(0);
  }
  await page.goto(`${mosque}/print`);
  await page.emulateMedia({ media: 'print' });
  await expect(strip(page)).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await page.goto(`${mosque}/events`);
  await expect(page.getByText('Arabic for beginners').first()).toBeVisible();
  expect(faults).toEqual([]);
});
