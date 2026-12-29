import { createTransport, type NodemailerError } from 'nodemailer';

export interface Email {
  to: string;
  subject: string;
  text: string;
  /** Where a mail program may end these messages by itself, in one step (RFC 8058). */
  stopLink?: string;
}
/**
 * `temporary` and `refused` mean the message certainly did not leave. `unknown` means the
 * connection ended at a point where the server may have accepted it.
 */
export type SendResult = 'sent' | 'temporary' | 'refused' | 'unknown';
export interface Mailer {
  send(email: Email, key: string): Promise<SendResult>;
  close(): void;
}

const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH']);
const BEFORE_THE_MESSAGE = new Set(['EDNS', 'ETLS', 'EAUTH', 'ENOAUTH', 'ECONFIG', 'EPROXY']);
const OPENING = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);

/** Only a clear sign that nothing was accepted allows another try. */
export function classify(error: Partial<NodemailerError>): Exclude<SendResult, 'sent'> {
  // The server answered with a refusal, so it did not take the message.
  if (error.responseCode) return error.responseCode >= 500 ? 'refused' : 'temporary';
  if (error.code === 'EENVELOPE') return 'refused';
  if (
    NEVER_CONNECTED.has(error.originalCode ?? error.code ?? '') ||
    BEFORE_THE_MESSAGE.has(error.code ?? '') ||
    OPENING.has(error.timeoutType ?? '')
  )
    return 'temporary';
  return 'unknown';
}

export function smtpMailer(options: { url: string; from: string; requireTLS: boolean }): Mailer {
  const url = new URL(options.url);
  const transport = createTransport({
    host: url.hostname,
    port: Number(url.port) || (url.protocol === 'smtps:' ? 465 : 587),
    secure: url.protocol === 'smtps:',
    requireTLS: options.requireTLS && url.protocol === 'smtp:',
    ...(url.username
      ? { auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    // Shorter than a job's lease, so a stuck server ends this try before the next one starts.
    socketTimeout: 20_000,
    // Messages are plain text that we write. Nothing may be read from disk or fetched.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send({ stopLink, ...email }, key) {
      try {
        await transport.sendMail({
          from: options.from,
          ...email,
          messageId: `<${key.replace(/[^a-z0-9.-]/gi, '.')}@${new URL(`http://${domainOf(options.from)}`).hostname}>`,
          headers: {
            'Auto-Submitted': 'auto-generated',
            ...(stopLink
              ? {
                  'List-Unsubscribe': `<${stopLink}>`,
                  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                }
              : {}),
          },
        });
        return 'sent';
      } catch (error) {
        return classify(error as Partial<NodemailerError>);
      }
    },
    close: () => transport.close(),
  };
}

const domainOf = (from: string) => /@([^>\s]+)/.exec(from)?.[1] ?? 'localhost';
