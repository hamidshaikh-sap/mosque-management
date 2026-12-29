import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.js';
import { classify, smtpMailer, type Mailer } from '../src/mail.js';
import { startSmtp } from './smtp.js';

const email = { to: 'someone@example.org', subject: 'Subject', text: 'Line one\nLine two' };
let smtp: Awaited<ReturnType<typeof startSmtp>>;
let mailer: Mailer;
beforeEach(async () => {
  smtp = await startSmtp();
  mailer = smtpMailer({ url: smtp.url, from: 'Example <no-reply@example.org>', requireTLS: false });
});
afterEach(async () => {
  mailer.close();
  await smtp.stop();
});

describe('what a mail server can answer', () => {
  it.each([
    ['accept', 'sent', 1],
    ['refuse_person', 'refused', 0],
    ['busy', 'temporary', 0],
    // It took the whole message, then the line went dead. It may well deliver it.
    ['drop_after_message', 'unknown', 1],
  ] as const)('%s → %s', async (behaviour, result, taken) => {
    smtp.behave(behaviour);
    expect(await mailer.send(email, 'event:1:2')).toBe(result);
    expect(smtp.messages).toHaveLength(taken);
  });
  it('knows that nothing left when nobody answers the port', async () => {
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
    const { port } = probe.address() as AddressInfo;
    await new Promise((done) => probe.close(done));
    const dead = smtpMailer({
      url: `smtp://127.0.0.1:${port}`,
      from: 'no-reply@example.org',
      requireTLS: false,
    });
    expect(await dead.send(email, 'k')).toBe('temporary');
  });
  it('sends nothing over an open line when a secure one is required', async () => {
    const strict = smtpMailer({ url: smtp.url, from: 'no-reply@example.org', requireTLS: true });
    expect(await strict.send(email, 'k')).toBe('temporary');
    expect(smtp.messages).toEqual([]);
  });
  it('lets a mail program stop personal messages in one step, and offers it nowhere else', async () => {
    await mailer.send({ ...email, stopLink: 'https://example.org/stop/abc' }, 'k1');
    await mailer.send(email, 'k2');
    const [personal, staff] = smtp.messages.map((m) => m.text);
    expect(personal).toMatch(/^List-Unsubscribe: <https:\/\/example\.org\/stop\/abc>$/im);
    expect(personal).toMatch(/^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/im);
    expect(staff).not.toMatch(/List-Unsubscribe/i);
  });
  it('gives a repeat the same message number, so a mail server can drop it', async () => {
    await mailer.send(email, 'event:1:2');
    await mailer.send(email, 'event:1:2');
    const ids = smtp.messages.map((m) => /^Message-ID: (.*)$/im.exec(m.text)?.[1]);
    expect(ids[0]).toBe('<event.1.2@example.org>');
    expect(ids[1]).toBe(ids[0]);
  });
});

it('treats any error it does not recognise as unknown', () => {
  expect(classify({})).toBe('unknown');
  expect(classify({ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' })).toBe('unknown');
  expect(classify({ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' })).toBe('temporary');
  expect(classify({ code: 'ESOCKET', originalCode: 'ECONNRESET' })).toBe('unknown');
});

describe('settings', () => {
  const good = {
    DATABASE_WORKER_URL: 'postgres://x/y?sslmode=verify-full',
    STAFF_ORIGIN: 'https://staff.example.org',
    PUBLIC_ORIGIN: 'https://example.org',
    SMTP_URL: 'smtps://mail.example.org',
    MAIL_FROM: 'no-reply@example.org',
  };
  it('names a missing setting and never shows a value', () => {
    expect(() => readConfig({ ...good, SMTP_URL: 'ftp://planted' })).toThrow(/SMTP_URL/);
    expect(() => readConfig({ ...good, SMTP_URL: 'ftp://planted' })).not.toThrow(/planted/);
    expect(() => readConfig({ ...good, MAIL_FROM: undefined })).toThrow(/MAIL_FROM/);
  });
  it('refuses plain staff links and an unchecked database in production', () => {
    expect(readConfig({ ...good, NODE_ENV: 'production' }).STAFF_ORIGIN).toBe(good.STAFF_ORIGIN);
    expect(() =>
      readConfig({ ...good, NODE_ENV: 'production', STAFF_ORIGIN: 'http://staff.example.org' }),
    ).toThrow(/STAFF_ORIGIN/);
    expect(() =>
      readConfig({ ...good, NODE_ENV: 'production', DATABASE_WORKER_URL: 'postgres://x/y' }),
    ).toThrow(/DATABASE_WORKER_URL/);
  });
});
