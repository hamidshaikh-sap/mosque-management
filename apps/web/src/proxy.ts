import { NextResponse, type NextRequest } from 'next/server';
import { offered } from '@/i18n/languages';
import { settings } from '@/lib/settings';

const YEAR = 365 * 24 * 60 * 60;

/** Two hosts, one application. Everything a host must not serve stops here. */
export function proxy(request: NextRequest) {
  const { PUBLIC_ORIGIN, STAFF_ORIGIN, API_INTERNAL_URL, SHOW_DRAFT_TRANSLATIONS, DEMONSTRATION } =
    settings();
  const host = request.headers.get('host')?.toLowerCase();
  const staff = host === new URL(STAFF_ORIGIN).host;
  if (!staff && host !== new URL(PUBLIC_ORIGIN).host)
    return new NextResponse('This address is not served here.', { status: 421 });

  const { pathname, search, searchParams } = request.nextUrl;
  // The API checks the host again, so this passes the address on and decides nothing.
  if (pathname.startsWith('/v1/'))
    return NextResponse.rewrite(new URL(pathname + search, API_INTERNAL_URL));
  // Mail programs stop messages with a request that no page answers (RFC 8058). Only the address
  // counts, so nothing else of the request is passed on.
  if (!staff && request.method === 'POST' && /^\/stop\/[\w-]+$/.test(pathname))
    return stopFromMail(request, new URL(`/v1/public${pathname}`, API_INTERNAL_URL), host);
  // `/staff` is where the files live, not an address. The offline worker is for the public only.
  if (/^\/staff(\/|$)/.test(pathname) || (staff && /^\/(sw\.js|manifest)/.test(pathname)))
    return new NextResponse('There is nothing at this address.', { status: 404 });

  // Somebody else may use this device next, and no other site should learn where the visitor was.
  const quiet = staff || /^\/m\/[^/]+\/(help|give|give\/thanks)$/.test(pathname);

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    // Positions on the day line are style attributes, which cannot carry a nonce.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  const languages = offered(SHOW_DRAFT_TRANSLATIONS === 'true');
  const pick = (value: string | null | undefined) => languages.find((l) => l === value);
  const asked = pick(searchParams.get('lang'));
  const language = staff ? 'en' : (asked ?? pick(request.cookies.get('lang')?.value) ?? 'en');

  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  headers.set('x-nonce', nonce);
  headers.set('x-language', language);
  headers.set('x-path', pathname + search);

  const response = staff
    ? NextResponse.rewrite(
        new URL(`/staff${pathname === '/' ? '' : pathname}${search}`, request.url),
        {
          request: { headers },
        },
      )
    : NextResponse.next({ request: { headers } });
  const secure = PUBLIC_ORIGIN.startsWith('https://');
  if (asked && !staff)
    response.cookies.set('lang', asked, { path: '/', maxAge: YEAR, sameSite: 'lax', secure });
  for (const [name, value] of Object.entries({
    'content-security-policy': policy,
    'x-content-type-options': 'nosniff',
    'referrer-policy': quiet ? 'no-referrer' : 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'cross-origin-opener-policy': 'same-origin',
    ...(secure ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
    ...(quiet ? { 'cache-control': 'no-store' } : {}),
    ...(staff || DEMONSTRATION === 'true' ? { 'x-robots-tag': 'noindex' } : {}),
  }))
    response.headers.set(name, value);
  return response;
}

async function stopFromMail(request: NextRequest, address: URL, host: string) {
  const from = request.headers.get('x-forwarded-for');
  const answer = await fetch(address, {
    method: 'POST',
    headers: { 'x-forwarded-host': host, ...(from ? { 'x-forwarded-for': from } : {}) },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  return new NextResponse(null, { status: answer?.status ?? 503 });
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'] };
