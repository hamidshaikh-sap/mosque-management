import { Inject, Injectable } from '@nestjs/common';
import * as oidc from 'openid-client';
import { CONFIG, type Config } from '../config.js';

export interface SignIn {
  issuer: string;
  subject: string;
  name: string;
  /** Only when the provider says it verified the address. */
  email: string | null;
  mfa: boolean;
  /** When the person last proved who they are. Null when the provider does not say. */
  authenticatedAt: Date | null;
  idToken: string;
}
export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
}
/** Staff must have signed in at the provider within half a day. This also makes it report when. */
const STAFF_MAX_AGE_S = 12 * 3600;

/** Nobody can sign in for now. People already signed in, and visitors, are not affected. */
export class ProviderUnavailable extends Error {}

@Injectable()
export class OidcProvider {
  private discovered: Promise<oidc.Configuration> | undefined;
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  newAttempt(): Attempt {
    return {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
    };
  }

  async authorizationUrl(
    attempt: Attempt,
    redirectUri: string,
    options: { staff: boolean; stepUp: boolean },
  ): Promise<string> {
    const url = oidc.buildAuthorizationUrl(await this.provider(), {
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
      code_challenge_method: 'S256',
      state: attempt.state,
      nonce: attempt.nonce,
      ...(options.staff ? { max_age: String(STAFF_MAX_AGE_S) } : {}),
      ...(options.stepUp ? { prompt: 'login' } : {}),
      ...(options.staff && this.config.OIDC_MFA_ACR.length
        ? { acr_values: this.config.OIDC_MFA_ACR.join(' ') }
        : {}),
    });
    return url.href;
  }

  /** Exchange the code. The library checks state, nonce, PKCE, issuer, audience, signature and expiry. */
  async finish(callback: URL, attempt: Attempt, staff: boolean): Promise<SignIn> {
    const tokens = await oidc.authorizationCodeGrant(await this.provider(), callback, {
      expectedState: attempt.state,
      expectedNonce: attempt.nonce,
      pkceCodeVerifier: attempt.verifier,
      idTokenExpected: true,
      ...(staff ? { maxAge: STAFF_MAX_AGE_S } : {}),
    });
    const claims = tokens.claims();
    if (!claims || !tokens.id_token) throw new Error('The provider sent no ID token.');
    const amr = Array.isArray(claims.amr) ? claims.amr.map(String) : [];
    const acr = typeof claims.acr === 'string' ? claims.acr : '';
    return {
      issuer: claims.iss,
      subject: claims.sub,
      name:
        typeof claims.name === 'string' && claims.name.trim()
          ? claims.name.trim().slice(0, 120)
          : 'Unnamed account',
      email:
        // Plain ASCII only: some other letters turn into ASCII ones when lower-cased.
        typeof claims.email === 'string' &&
        claims.email_verified === true &&
        /^[\x21-\x7e]+$/.test(claims.email)
          ? claims.email.toLowerCase()
          : null,
      mfa:
        amr.some((m) => this.config.OIDC_MFA_AMR.includes(m)) ||
        this.config.OIDC_MFA_ACR.includes(acr),
      authenticatedAt:
        typeof claims.auth_time === 'number' ? new Date(claims.auth_time * 1000) : null,
      idToken: tokens.id_token,
    };
  }

  async signOutUrl(idToken: string | null, returnTo: string): Promise<string | null> {
    const provider = await this.provider();
    if (!provider.serverMetadata().end_session_endpoint) return null;
    return oidc.buildEndSessionUrl(provider, {
      post_logout_redirect_uri: returnTo,
      ...(idToken ? { id_token_hint: idToken } : {}),
    }).href;
  }

  private provider(): Promise<oidc.Configuration> {
    this.discovered ??= oidc
      .discovery(
        new URL(this.config.OIDC_ISSUER),
        this.config.OIDC_CLIENT_ID,
        undefined,
        this.config.OIDC_CLIENT_SECRET
          ? oidc.ClientSecretBasic(this.config.OIDC_CLIENT_SECRET)
          : oidc.None(),
        this.config.NODE_ENV === 'production' ? {} : { execute: [oidc.allowInsecureRequests] },
      )
      .catch((error: unknown) => {
        // Try again on the next sign-in instead of keeping a failed lookup.
        this.discovered = undefined;
        throw new ProviderUnavailable('The identity provider did not answer', { cause: error });
      });
    return this.discovered;
  }
}
