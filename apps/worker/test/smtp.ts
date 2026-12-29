import { createServer, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

export type Behaviour = 'accept' | 'refuse_person' | 'busy' | 'drop_after_message' | 'hold_answer';

/** A tiny mail server that can misbehave at a chosen moment. Keeps every message it was given. */
export async function startSmtp() {
  const messages: { to: string; text: string }[] = [];
  const sockets = new Set<Socket>();
  let behaviour: Behaviour = 'accept';
  let taken: () => void = () => undefined;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    let to = '';
    let body: string | null = null;
    let pending = '';
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 test');
    socket.on('data', (chunk) => {
      pending += chunk.toString('utf8');
      for (let end = pending.indexOf('\r\n'); end >= 0; end = pending.indexOf('\r\n')) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (body !== null) {
          if (line !== '.') {
            body += `${line}\n`;
            continue;
          }
          messages.push({ to, text: body });
          body = null;
          taken();
          if (behaviour === 'drop_after_message') socket.destroy();
          else if (behaviour !== 'hold_answer') say('250 taken');
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') say('250 test');
        else if (verb === 'RCPT') {
          to = /<([^>]*)>/.exec(line)?.[1] ?? '';
          if (behaviour === 'refuse_person') say('550 no such person');
          else if (behaviour === 'busy') say('451 try later');
          else say('250 ok');
        } else if (verb === 'DATA') {
          body = '';
          say('354 go on');
        } else if (verb === 'QUIT') {
          say('221 bye');
          socket.end();
        } else say('250 ok');
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`,
    messages,
    behave: (b: Behaviour) => {
      behaviour = b;
    },
    /** Resolves when the server has taken one more message in full. */
    next: () =>
      new Promise<void>((done) => {
        taken = done;
      }),
    stop: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
