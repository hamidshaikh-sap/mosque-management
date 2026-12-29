import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Provider } from 'oidc-provider';

/** PKCE protects this client, so it holds no secret and proves itself with nothing else. */
const AUTH_METHOD = 'token_endpoint_auth_method';

export interface Account {
  sub: string;
  name: string;
  email: string;
  verified?: boolean;
  amr?: string[];
}

/** A real OpenID provider with no login page: it signs in whoever `next` names. */
export async function startProvider(redirectUris: string[]) {
  const accounts = new Map<string, Account>();
  let next: Account = { sub: 'nobody', name: 'Nobody', email: 'nobody@example.org' };
  const http: Server = createServer();
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  const issuer = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const provider = new Provider(issuer, {
    clients: [
      {
        client_id: 'mosque-network',
        [AUTH_METHOD]: 'none',
        redirect_uris: redirectUris,
        post_logout_redirect_uris: redirectUris.map((u) => `${new URL(u).origin}/`),
      },
    ],
    pkce: { required: () => true },
    claims: {
      openid: ['sub', 'amr', 'acr', 'auth_time'],
      profile: ['name'],
      email: ['email', 'email_verified'],
    },
    conformIdTokenClaims: false,
    features: { devInteractions: { enabled: false } },
    interactions: {
      url: (_ctx: unknown, interaction: { uid: string }) => `/interaction/${interaction.uid}`,
    },
    cookies: { keys: ['test-only'] },
    findAccount: (_ctx: unknown, sub: string) => ({
      accountId: sub,
      claims: () => {
        const a = accounts.get(sub);
        return { sub, name: a?.name, email: a?.email, email_verified: a?.verified ?? true };
      },
    }),
  });
  const handle = provider.callback();
  http.on('request', (req, res) => {
    void (async () => {
      if (!req.url?.startsWith('/interaction/')) return handle(req, res);
      const details = await provider.interactionDetails(req, res);
      accounts.set(next.sub, next);
      const grant = new provider.Grant({ accountId: next.sub, clientId: 'mosque-network' });
      grant.addOIDCScope('openid profile email');
      const grantId = await grant.save();
      await provider.interactionFinished(
        req,
        res,
        details.prompt.name === 'login'
          ? {
              login: { accountId: next.sub, amr: next.amr ?? ['pwd', 'mfa'] },
              consent: { grantId },
            }
          : { consent: { grantId } },
      );
    })().catch((e: unknown) => {
      res.statusCode = 500;
      res.end(String(e));
    });
  });

  return {
    issuer,
    signInAs: (account: Account) => {
      next = account;
    },
    /** Follow the provider's redirects like a browser until it returns to our callback. */
    async visit(url: string): Promise<string> {
      const jar = new Map<string, string>();
      let at = url;
      for (let hop = 0; hop < 12; hop++) {
        if (!at.startsWith(issuer)) return at;
        const res = await fetch(at, {
          redirect: 'manual',
          headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
        });
        for (const line of res.headers.getSetCookie()) {
          const [pair = ''] = line.split(';');
          jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
        }
        const location = res.headers.get('location');
        if (!location)
          throw new Error(`Provider stopped at ${res.status}: ${(await res.text()).slice(0, 300)}`);
        at = new URL(location, at).href;
      }
      throw new Error('Too many redirects');
    },
    stop: () => new Promise((done) => http.close(done)),
  };
}
export type TestProvider = Awaited<ReturnType<typeof startProvider>>;
