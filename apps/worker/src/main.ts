import { startTelemetry } from '@mosque/telemetry';
import { pino } from 'pino';
import { readConfig } from './config.js';
import { smtpMailer } from './mail.js';
import { webPusher } from './push.js';
import { Worker } from './worker.js';

const config = readConfig(process.env);
const log = pino({ level: config.LOG_LEVEL, base: { service: 'worker' } });
const { PUSH_PUBLIC_KEY: publicKey, PUSH_PRIVATE_KEY: privateKey, PUSH_CONTACT: contact } = config;
const worker = new Worker({
  config,
  log,
  telemetry: startTelemetry('worker', process.env),
  mailer: smtpMailer({
    url: config.SMTP_URL,
    from: config.MAIL_FROM,
    requireTLS: config.NODE_ENV === 'production',
  }),
  pusher: publicKey && privateKey && contact ? webPusher({ publicKey, privateKey, contact }) : null,
});
await worker.start();

let ending = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    if (ending) return;
    ending = true;
    log.info({ signal }, 'finishing current work');
    void worker.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
