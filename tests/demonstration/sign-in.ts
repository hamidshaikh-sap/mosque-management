import { EncryptJWT, importJWK, type JWK, jwtDecrypt, SignJWT } from 'jose';

/**
 * Stands in for a real sign-in service in the public demonstration: an OpenID provider, small enough
 * for a free Cloudflare Worker, where a visitor with the access code picks an invented person.
 * It proves nobody's identity and must never stand in front of real records. It says so itself:
 * its tokens carry the method `demonstration`, which only the demonstration's own API accepts.
 */
export interface Env {
  /** What visitors type once. Long and random, because nothing here slows down guessing. */
  ACCESS_CODE: string;
  CLIENT_ID: string;
  CLIENT_SECRET: string;
  /** The public and the staff address, separated by a comma. Nobody is sent anywhere else. */
  ORIGINS: string;
  /** Private ES256 key as a JWK. */
  SIGNING_KEY: string;
  /** 32 random bytes in base64url. Seals the cookie and the one-minute codes. */
  SEALING_KEY: string;
}

export const METHOD = 'demonstration';
/** The one kind of token that the standard (RFC 6750) names here. */
const KIND = 'Bearer';
const CALLBACK = '/v1/auth/callback';
const COOKIE = '__Host-demonstration';

/** The invented accounts from packages/db/src/seed.ts, with what each of them can do. */
export const ACCOUNTS = [
  ['01', 'Nadia Network', 'Whole network: operators, mosques, who may do what'],
  ['02', 'Omar Operator', 'Operator of North and West: their people and settings'],
  ['03', 'Sara Site', 'North: runs the mosque, its events, rooms and services'],
  ['04', 'Edris Editor', 'North: writes timetables, notices and events'],
  ['05', 'Rukhsana Reviewer', 'North: approves what Edris wrote'],
  ['06', 'Bilal Central', 'Central: runs another operator’s mosque'],
  ['07', 'Maryam Member', 'A member of the public, with no staff access'],
].map(([number = '', name = '', about = '']) => ({
  sub: `10000000-0000-4000-8000-0000000000${number}`,
  name,
  about,
  email: `${name.split(' ')[0]?.toLowerCase()}@example.org`,
}));

const bytes = (text: string) => new TextEncoder().encode(text);
const base64url = (data: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const digest = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)));

/** Takes the same time wherever the two texts differ. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((sum, byte, i) => sum | (byte ^ (y[i] ?? 0)), 0) === 0;
}

const sealingKey = (env: Env) =>
  Uint8Array.from(atob(env.SEALING_KEY.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );
const seal = (env: Env, purpose: string, lifetime: string, claims: Record<string, unknown>) =>
  new EncryptJWT(claims)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setAudience(purpose)
    .setExpirationTime(lifetime)
    .encrypt(sealingKey(env));
/** What was sealed for this purpose, or null when it is absent, old or not ours. */
const open = (env: Env, purpose: string, sealed: string | undefined) =>
  sealed
    ? jwtDecrypt(sealed, sealingKey(env), { audience: purpose, requiredClaims: ['exp'] }).then(
        (r) => r.payload,
        () => null,
      )
    : Promise.resolve(null);

const json = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

const STYLE = `
*{box-sizing:border-box}body{margin:0;background:#fafaf4;color:#14261f;font:1.0625rem/1.5 Seravek,"Gill Sans Nova",Ubuntu,Calibri,"DejaVu Sans",sans-serif}
.note{margin:0;padding:.5rem 1rem;background:#d3ae5b;border-bottom:2px solid #14261f;text-align:center}
main{max-width:40rem;margin:0 auto;padding:2rem 1rem 4rem}h1{margin:0 0 .5rem;font:600 2rem/1.2 "Iowan Old Style","Palatino Linotype",Georgia,serif;color:#0a3f36}
label{display:block;margin:1.5rem 0 .25rem;font-weight:700}input{width:100%;min-height:3rem;padding:.5rem .75rem;border:2px solid #4d5f57;background:#fff;font:inherit;letter-spacing:.08em}
button{font:inherit;color:inherit;cursor:pointer}.go{margin-top:1rem;min-height:3rem;padding:.5rem 1.5rem;border:0;background:#0b5c48;color:#fafaf4;font-weight:700}
ul{list-style:none;margin:1.5rem 0 0;padding:0;border-top:1px solid #cfcdb4}li{border-bottom:1px solid #cfcdb4}
li button{display:block;width:100%;padding:.75rem .5rem;border:0;background:none;text-align:start}li button:hover{background:#f1f0e2}li strong{display:block;color:#0a3f36;font-size:1.125rem}
:focus-visible{outline:3px solid #0b5c48;outline-offset:2px}.bad{padding:.75rem 1rem;border-inline-start:4px solid #9c2f1f;background:#fbeae6}`;

/** Only fixed words reach these pages, never anything from the request. */
async function page(env: Env, title: string, body: string, status = 200) {
  const style = base64url(await crypto.subtle.digest('SHA-256', bytes(STYLE)));
  const hash = style.replaceAll('-', '+').replaceAll('_', '/').padEnd(44, '=');
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style><header class="note"><strong>Demonstration.</strong> These mosques, people and prayer times are invented. Do not use them.</header><main><h1>${title}</h1>${body}</main></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': `default-src 'none'; style-src 'sha256-${hash}'; form-action 'self' ${origins(env).join(' ')}; frame-ancestors 'none'; base-uri 'none'`,
        'referrer-policy': 'same-origin',
        'strict-transport-security': 'max-age=31536000',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex',
      },
    },
  );
}
const origins = (env: Env) => env.ORIGINS.split(',').map((o) => o.trim());

/** What the platform asked for, or null when any part of it is not as agreed. */
function readRequest(env: Env, query: URLSearchParams) {
  const get = (name: string) => query.get(name) ?? '';
  const redirect = get('redirect_uri');
  const ok =
    get('client_id') === env.CLIENT_ID &&
    get('response_type') === 'code' &&
    get('code_challenge_method') === 'S256' &&
    /^[\w-]{43}$/.test(get('code_challenge')) &&
    get('scope').split(' ').includes('openid') &&
    origins(env).some((o) => redirect === o + CALLBACK);
  return ok
    ? { redirect, state: get('state'), nonce: get('nonce'), challenge: get('code_challenge') }
    : null;
}

async function authorize(request: Request, env: Env, url: URL): Promise<Response> {
  const asked = readRequest(env, url.searchParams);
  if (!asked)
    return page(
      env,
      'Start from the demonstration site',
      '<p>This page only opens from there. Go back and choose “Sign in”.</p>',
      400,
    );
  const cookie = new RegExp(`(?:^|; )${COOKIE}=([\\w.-]+)`).exec(
    request.headers.get('cookie') ?? '',
  );
  const known = (await open(env, 'visitor', cookie?.[1])) !== null;
  let wrong = false;
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return json({ error: 'wrong_origin' }, 403);
    const form = await request.formData();
    const [code, person] = [form.get('code'), form.get('person')];
    if (typeof code === 'string') {
      const typed = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (await same(typed, env.ACCESS_CODE.replace(/[^A-Z0-9]/g, ''))) {
        const sealed = await seal(env, 'visitor', '12h', {});
        return new Response(null, {
          status: 303,
          headers: {
            location: url.href,
            'set-cookie': `${COOKIE}=${sealed}; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax`,
          },
        });
      }
      wrong = true;
    }
    const account = ACCOUNTS.find((a) => a.sub === person);
    if (known && account) {
      const back = new URL(asked.redirect);
      back.search = new URLSearchParams({
        code: await seal(env, 'code', '60s', {
          person: account.sub,
          redirect: asked.redirect,
          nonce: asked.nonce,
          challenge: asked.challenge,
        }),
        state: asked.state,
        iss: url.origin,
      }).toString();
      return new Response(null, { status: 303, headers: { location: back.href } });
    }
  }
  if (!known)
    return page(
      env,
      'Enter the access code',
      `<p>The person who showed you this demonstration has it. Never type a real password here.</p>${
        wrong
          ? '<p class="bad" role="alert" id="problem">That is not the access code. Check it and type it again.</p>'
          : ''
      }<form method="post"><label for="code">Access code</label><input id="code" name="code" required autofocus autocomplete="off" autocapitalize="characters" spellcheck="false"${wrong ? ' aria-describedby="problem" aria-invalid="true"' : ''}><button class="go">Continue</button></form>`,
      wrong ? 403 : 200,
    );
  return page(
    env,
    'Who do you want to be?',
    `<p>Each invented person may do different things. A real service asks for a password and a second step here.</p><form method="post"><ul>${ACCOUNTS.map(
      (a) =>
        `<li><button name="person" value="${a.sub}"><strong>${a.name}</strong>${a.about}</button></li>`,
    ).join('')}</ul></form>`,
  );
}

async function token(request: Request, env: Env, url: URL): Promise<Response> {
  const refuse = (error: string, status = 400) => json({ error }, status);
  const basic = /^Basic (.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  let pair: string[];
  try {
    pair = atob(basic)
      .split(':')
      .map((part) => decodeURIComponent(part.replaceAll('+', ' ')));
  } catch {
    pair = [];
  }
  const [id = '', secret = ''] = pair;
  if (!((await same(id, env.CLIENT_ID)) && (await same(secret, env.CLIENT_SECRET))))
    return refuse('invalid_client', 401);
  const form = await request.formData();
  const get = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  if (get('grant_type') !== 'authorization_code') return refuse('unsupported_grant_type');
  const code = await open(env, 'code', get('code'));
  const account = ACCOUNTS.find((a) => a.sub === code?.person);
  if (
    !code ||
    !account ||
    code.redirect !== get('redirect_uri') ||
    code.challenge !== base64url(await digest(get('code_verifier')))
  )
    return refuse('invalid_grant');
  const key = JSON.parse(env.SIGNING_KEY) as JWK;
  const now = Math.floor(Date.now() / 1000);
  const idToken = await new SignJWT({
    name: account.name,
    email: account.email,
    email_verified: true,
    amr: [METHOD],
    auth_time: now,
    ...(code.nonce ? { nonce: code.nonce } : {}),
  })
    .setProtectedHeader({ alg: 'ES256', kid: key.kid ?? '' })
    .setIssuer(url.origin)
    .setSubject(account.sub)
    .setAudience(env.CLIENT_ID)
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(await importJWK(key, 'ES256'));
  // Nothing accepts the access token. The standard only wants one to be there.
  return json({
    access_token: crypto.randomUUID(),
    token_type: KIND,
    expires_in: 60,
    id_token: idToken,
  });
}

export async function answer(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  switch (`${request.method} ${url.pathname}`) {
    case 'GET /.well-known/openid-configuration':
      return json({
        issuer: url.origin,
        authorization_endpoint: `${url.origin}/authorize`,
        token_endpoint: `${url.origin}/token`,
        jwks_uri: `${url.origin}/keys`,
        end_session_endpoint: `${url.origin}/sign-out`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        scopes_supported: ['openid', 'profile', 'email'],
        id_token_signing_alg_values_supported: ['ES256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
        authorization_response_iss_parameter_supported: true,
      });
    case 'GET /keys': {
      const { kty, crv, x, y, kid } = JSON.parse(env.SIGNING_KEY) as JWK;
      return json({ keys: [{ kty, crv, x, y, kid, use: 'sig', alg: 'ES256' }] });
    }
    case 'GET /authorize':
    case 'POST /authorize':
      return authorize(request, env, url);
    case 'POST /token':
      return token(request, env, url);
    case 'GET /sign-out': {
      const back = url.searchParams.get('post_logout_redirect_uri') ?? '';
      const known = URL.canParse(back) && origins(env).includes(new URL(back).origin);
      return known
        ? new Response(null, { status: 303, headers: { location: back } })
        : page(env, 'You are signed out', '<p>You can close this page.</p>');
    }
    default:
      return page(
        env,
        'There is nothing at this address',
        '<p>Go back to the demonstration.</p>',
        404,
      );
  }
}

export default { fetch: answer };
