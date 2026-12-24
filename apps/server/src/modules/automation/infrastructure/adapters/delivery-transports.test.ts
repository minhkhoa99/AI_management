import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import {
  type AddressInfo,
  createServer as createTcpServer,
  type Server as TcpServer,
} from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type DeliveryActionConfig, saveDeliveryActionRequestSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingDelivery } from '../../application/ports/delivery.ports';
import { buildDedupeKey } from '../../domain/outbox-item';
import { renderMessage } from '../../domain/rendered-message';
import { CommandDeliveryTransport } from './command-delivery.transport';
import { HttpDeliveryTransport } from './http-delivery.transport';
import { SmtpDeliveryTransport } from './smtp-delivery.transport';

const NEVER = new AbortController().signal;
let folder: string;
const servers: Array<Server | TcpServer> = [];

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'aiteam-transport-'));
});
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  rmSync(folder, { recursive: true, force: true });
});

async function listen(server: Server | TcpServer): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function outgoing(
  config: DeliveryActionConfig,
  texts: Record<string, string>,
  secrets: Record<string, string> = {},
): OutgoingDelivery {
  const storedPath = path.join(folder, 'anh.png');
  writeFileSync(storedPath, 'PNG-CONTENT');
  return {
    deliveryId: 'delivery-1',
    config,
    rendered: renderMessage(config, texts),
    texts,
    files: [{ field: 'anh', fileName: 'ảnh bìa.png', size: 11, sha256: 'x', storedPath }],
    secrets: new Map(Object.entries(secrets)),
  };
}

describe('HTTP delivery', () => {
  const transport = new HttpDeliveryTransport();
  let received: Array<{ request: IncomingMessage; body: string }>;

  async function startServer(status: number, answer = '', headers = {}): Promise<string> {
    received = [];
    const server = createHttpServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({ request, body: Buffer.concat(chunks).toString('utf8') });
        if (status === 0) request.socket.destroy();
        else response.writeHead(status, { connection: 'close', ...headers }).end(answer);
      });
    });
    return `http://127.0.0.1:${await listen(server)}`;
  }
  const post = (origin: string): DeliveryActionConfig => ({
    kind: 'http',
    method: 'POST',
    url: `${origin}/bot{{secret.token}}/gui?chu_de={{chu_de}}`,
    headers: [{ name: 'Authorization', value: 'Bearer {{secret.token}}' }],
    body: { kind: 'json', template: '{"text": "{{noi_dung}}", "n": 1, "tags": ["{{chu_de}}"]}' },
  });
  const texts = { noi_dung: 'Dòng "1"\nDòng 2 {{secret.token}}', chu_de: 'a&b=c/..' };

  it('fills values safely and never lets a value name a secret', async () => {
    const origin = await startServer(200, 'ok');
    const outcome = await transport.sendDelivery(
      outgoing(post(origin), texts, { token: '123:ABC' }),
      NEVER,
    );
    expect(outcome).toEqual({ kind: 'sent', detail: 'HTTP 200: ok' });
    const [call] = received;
    expect(call?.request.url).toBe('/bot123:ABC/gui?chu_de=a%26b%3Dc%2F..');
    expect(call?.request.headers.authorization).toBe('Bearer 123:ABC');
    expect(JSON.parse(call?.body ?? '')).toEqual({
      text: 'Dòng "1"\nDòng 2 {{secret.token}}',
      n: 1,
      tags: ['a&b=c/..'],
    });
  });

  it('uploads a file as a multipart part', async () => {
    const origin = await startServer(201);
    const config: DeliveryActionConfig = {
      kind: 'http',
      method: 'POST',
      url: `${origin}/anh`,
      headers: [],
      body: {
        kind: 'multipart',
        fields: [
          { name: 'caption', value: 'Bài: {{noi_dung}}' },
          { name: 'photo', value: '{{anh}}' },
        ],
      },
    };
    expect((await transport.sendDelivery(outgoing(config, texts), NEVER)).kind).toBe('sent');
    expect(received[0]?.request.headers['content-type']).toMatch(/^multipart\/form-data; boundary/);
    expect(received[0]?.body).toContain('PNG-CONTENT');
    expect(received[0]?.body).toContain('Bài: Dòng "1"');
  });

  it.each([
    [429, '', { kind: 'not_sent', retry: true }],
    [400, 'bad', { kind: 'not_sent', retry: false }],
    [500, '', { kind: 'unknown' }],
    [200, '{"ok":false,"error":"channel_not_found"}', { kind: 'not_sent', retry: false }],
    [0, '', { kind: 'unknown' }],
  ])('classifies the answer %i %s', async (status, answer, expected) => {
    const origin = await startServer(status, answer);
    expect(
      await transport.sendDelivery(outgoing(post(origin), texts, { token: 't' }), NEVER),
    ).toMatchObject(expected);
  });

  it('does not follow redirects, and tries again when nobody listens', async () => {
    const target = await startServer(200);
    const targetCalls = received;
    const origin = await startServer(307, '', { location: `${target}/khac` });
    const redirected = outgoing(post(origin), texts, { token: 't' });
    expect((await transport.sendDelivery(redirected, NEVER)).kind).toBe('unknown');
    expect(targetCalls).toEqual([]);

    const closed = createTcpServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    const refused = outgoing(post(`http://127.0.0.1:${port}`), texts, { token: 't' });
    expect(await transport.sendDelivery(refused, NEVER)).toMatchObject({
      kind: 'not_sent',
      retry: true,
    });
  });
});

describe('email delivery', () => {
  const transport = new SmtpDeliveryTransport();
  const email = (port: number, username = ''): DeliveryActionConfig => ({
    kind: 'email',
    host: '127.0.0.1',
    port,
    security: 'none',
    username,
    from: 'toi@example.com',
    fromName: 'Nguyễn A',
    to: '{{email}}',
    subject: 'Ứng tuyển {{vi_tri}}',
    body: 'Chào {{email}}',
  });
  const texts = { email: 'hr@example.com', vi_tri: 'Kỹ sư' };

  /** A minimal SMTP server; `answers` overrides replies per command ("" hangs up). */
  async function startSmtp(answers: Record<string, string> = {}) {
    const messages: string[] = [];
    const commands: string[] = [];
    const server = createTcpServer((socket) => {
      let isReadingMessage = false;
      let buffered = '';
      const reply = (command: string, standard: string) => {
        const answer = answers[command] ?? standard;
        if (answer === '') socket.destroy();
        else socket.write(`${answer}\r\n`);
      };
      socket.on('error', () => undefined);
      reply('GREETING', '220 test ESMTP');
      socket.on('data', (chunk) => {
        buffered += chunk.toString('utf8');
        if (isReadingMessage) {
          if (!buffered.includes('\r\n.\r\n')) return;
          messages.push(buffered);
          buffered = '';
          isReadingMessage = false;
          reply('MESSAGE', '250 queued as 42');
          return;
        }
        for (const line of buffered.split('\r\n').slice(0, -1)) {
          const command = line.split(' ')[0]?.toUpperCase() ?? '';
          commands.push(line);
          if (command === 'EHLO') reply(command, '250-test\r\n250 AUTH PLAIN');
          else if (command === 'AUTH') reply(command, '235 ok');
          else if (command === 'DATA') {
            reply(command, '354 go');
            isReadingMessage = true;
          } else reply(command, '250 ok');
        }
        buffered = '';
      });
    });
    return { port: await listen(server), messages, commands };
  }

  it('sends the message with its attachment', async () => {
    const smtp = await startSmtp();
    const outcome = await transport.sendDelivery(
      outgoing(email(smtp.port, 'toi'), texts, { password: 'mat-khau' }),
      NEVER,
    );
    expect(outcome).toEqual({ kind: 'sent', detail: '250 queued as 42' });
    expect(smtp.commands).toContain('RCPT TO:<hr@example.com>');
    expect(smtp.commands.some((line) => line.startsWith('AUTH PLAIN'))).toBe(true);
    expect(smtp.messages[0]).toContain('Message-ID: <delivery-1@example.com>');
    expect(smtp.messages[0]).toContain(Buffer.from('PNG-CONTENT').toString('base64'));
  });

  it.each([
    ['a refused greeting', { GREETING: '421 busy' }, { kind: 'not_sent', retry: true }],
    ['a wrong password', { AUTH: '535 no' }, { kind: 'not_sent', retry: false }],
    ['a refused recipient', { RCPT: '550 no such user' }, { kind: 'not_sent', retry: false }],
    ['a busy mailbox', { RCPT: '450 later' }, { kind: 'not_sent', retry: true }],
    ['a refused message', { MESSAGE: '554 spam' }, { kind: 'not_sent', retry: false }],
    ['a hang-up after the message', { MESSAGE: '' }, { kind: 'unknown' }],
  ])('classifies %s', async (_label, answers, expected) => {
    const smtp = await startSmtp(answers as Record<string, string>);
    const outcome = await transport.sendDelivery(
      outgoing(email(smtp.port, 'toi'), texts, { password: 'p' }),
      NEVER,
    );
    expect(outcome).toMatchObject(expected);
  });

  it('refuses header injection, wrong addresses and too many recipients', () => {
    const config = email(25);
    const render = (changed: Record<string, string>) => () =>
      renderMessage(config, { ...texts, ...changed });
    expect(render({ vi_tri: 'x\r\nBcc: a@b.c' })).toThrow('xuống dòng');
    expect(render({ email: 'khong-phai-email' })).toThrow('không hợp lệ');
    expect(render({ email: Array(11).fill('a@example.com').join(',') })).toThrow('Tối đa');
  });
});

describe('command delivery', () => {
  const transport = new CommandDeliveryTransport({ terminateProcessTree: () => undefined });
  const script = (source: string) => {
    const file = path.join(folder, 'gui.cjs');
    writeFileSync(file, source);
    return { kind: 'command' as const, command: `"${process.execPath}" "${file}"` };
  };

  it('passes the item on stdin and secrets in the environment', async () => {
    const config = script(`
      let input = '';
      process.stdin.on('data', (chunk) => (input += chunk));
      process.stdin.on('end', () => {
        const item = JSON.parse(input);
        console.log(item.fields.noi_dung === '"; exit 1; $(x)' && item.files.anh.endsWith('.png')
          && process.env.AITEAM_SECRET_TOKEN === 'bi-mat' ? 'dung' : 'sai');
      });`);
    const outcome = await transport.sendDelivery(
      outgoing(config, { noi_dung: '"; exit 1; $(x)' }, { token: 'bi-mat' }),
      NEVER,
    );
    expect(outcome).toEqual({ kind: 'sent', detail: 'Mã thoát 0: dung' });
  });

  it.each([
    [10, { kind: 'not_sent', retry: true }],
    [1, { kind: 'unknown' }],
  ])('reads exit code %i', async (code, expected) => {
    const outcome = await transport.sendDelivery(
      outgoing(script(`process.exit(${code})`), { noi_dung: 'x' }),
      NEVER,
    );
    expect(outcome).toMatchObject(expected);
  });
});

describe('command delivery that does not end cleanly', { timeout: 20_000 }, () => {
  const transport = new CommandDeliveryTransport({ terminateProcessTree: () => undefined });
  const send = (source: string, signal = NEVER, secret = 'bi-mat') => {
    const file = path.join(folder, 'gui.cjs');
    writeFileSync(file, source);
    const command = `"${process.execPath}" "${file}"`;
    return transport.sendDelivery(
      outgoing({ kind: 'command', command }, { noi_dung: 'x' }, { token: secret }),
      signal,
    );
  };

  it('does not wait for a program the script left behind', async () => {
    const outcome = await send(`
      require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'],
        { stdio: 'inherit', detached: true }).unref();
      console.log('xong'); process.exit(0);`);
    expect(outcome).toEqual({ kind: 'sent', detail: 'Mã thoát 0: xong' });
  });

  it('gives up on a script that cannot be stopped', async () => {
    const outcome = await send('setTimeout(() => {}, 9000)', AbortSignal.timeout(300));
    expect(outcome.kind).toBe('unknown');
  });

  it('hides a secret also where long output was cut', async () => {
    const secret = 'S3CRET'.repeat(20);
    for (const extra of [1_950, 63_900]) {
      const outcome = await send(
        `process.stdout.write(process.env.AITEAM_SECRET_TOKEN + 'a'.repeat(${extra}))`,
        NEVER,
        secret,
      );
      expect(outcome.detail).not.toContain('S3CRET');
    }
  });
});

describe('action rules', () => {
  const request = (config: unknown, extra = {}) =>
    saveDeliveryActionRequestSchema.safeParse({
      name: 'A',
      config,
      fields: [
        { name: 'noi_dung', kind: 'text', required: true },
        { name: 'anh', kind: 'file', required: false },
      ],
      dedupeFields: [],
      secrets: [],
      ...extra,
    }).success;
  const http = (url: string, template = '{}') => ({
    kind: 'http',
    method: 'POST',
    url,
    headers: [],
    body: { kind: 'json', template },
  });

  it('refuses in a header what HTTP cannot carry, while the agent can still correct it', () => {
    const config = {
      ...http('https://a.example/x'),
      headers: [{ name: 'Title', value: '{{noi_dung}}' }],
    } as DeliveryActionConfig;
    expect(() => renderMessage(config, { noi_dung: 'Tiêu đề' })).toThrow('không dấu');
    expect(() => renderMessage(config, { noi_dung: 'Tieu de' })).not.toThrow();
  });

  it('keeps old content recognisable when an optional field is added or one is renamed', () => {
    const before = buildDedupeKey([], { a: 'Xin chào', b: 'x' }, []);
    expect(buildDedupeKey([], { a: 'Xin chào', b: 'x', them: '' }, [])).toBe(before);
    expect(buildDedupeKey([], { noi_dung: 'xin  chào ', b: 'x' }, [])).toBe(before);
    expect(buildDedupeKey([], { a: 'Xin chào', b: 'y' }, [])).not.toBe(before);
  });

  it('keeps the host fixed and templates resolvable', () => {
    expect(request(http('https://api.example.com/{{noi_dung}}'))).toBe(true);
    for (const url of [
      'https://{{noi_dung}}/x',
      'https://api.example.com{{noi_dung}}/x',
      'https://a@evil.example/x',
      'http://api.example.com/x',
      'https://api.example.com/{{la}}',
      'https://api.example.com/{{secret.token}}',
    ]) {
      expect(request(http(url)), url).toBe(false);
    }
    expect(request(http('https://a.example/x', '{"a": "{{anh}}"}'))).toBe(false);
    expect(request(http('https://a.example/x', '{"a": {{noi_dung}}}'))).toBe(false);
    expect(request(http('https://a.example/x'), { dedupeFields: ['anh'] })).toBe(false);
    expect(() =>
      renderMessage(http('https://a.example/x/{{noi_dung}}/y') as DeliveryActionConfig, {
        noi_dung: '..',
      }),
    ).toThrow('đường dẫn');
  });
});
