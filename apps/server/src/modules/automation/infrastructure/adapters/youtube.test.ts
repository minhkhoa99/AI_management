import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DeliveryActionConfig } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppLogger } from '../../../../shared/logging/app-logger';
import { renderMessage } from '../../domain/rendered-message';
import { GoogleOAuthAccount } from './google-oauth.account';
import { UPLOAD_RETRY_WAITS, YoutubeDeliveryTransport } from './youtube-delivery.transport';

const MEGABYTE = 1024 * 1024;
const config: DeliveryActionConfig = {
  kind: 'youtube',
  clientId: 'client.apps.googleusercontent.com',
  videoField: 'video',
  title: '{{tieu_de}}',
  description: '{{mo_ta}}',
  tags: '{{the}}',
  privacyStatus: 'private',
  containsSyntheticMedia: true,
  madeForKids: false,
};
const texts = { tieu_de: 'Tin sáng', mo_ta: 'Mô tả', the: 'tin, buổi sáng' };

let folder: string;
let server: Server;
let origin: string;
/** What the fake Google holds. */
let received: Buffer;
let opened: Array<{ body: unknown; authorization: string | undefined }>;
let tokenAnswer: { status: number; body: object };
let tokenRequests: URLSearchParams[];
let channels: object;
/** Called per upload request; returns true when it answered (or broke) the request itself. */
let interfere: (request: IncomingMessage, body: Buffer, response: ServerResponse) => boolean;

beforeEach(async () => {
  UPLOAD_RETRY_WAITS.delaysMs = [5, 5, 5, 5, 5, 5];
  folder = mkdtempSync(path.join(tmpdir(), 'aiteam-youtube-'));
  received = Buffer.alloc(0);
  opened = [];
  tokenRequests = [];
  tokenAnswer = {
    status: 200,
    body: {
      access_token: 'access',
      refresh_token: 'refresh-moi',
      scope:
        'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
    },
  };
  channels = { items: [{ snippet: { title: 'Kênh của tôi' } }] };
  interfere = () => false;
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('error', () => undefined);
    request.on('end', () => answer(request, Buffer.concat(chunks), response));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(folder, { recursive: true, force: true });
});

function answer(request: IncomingMessage, body: Buffer, response: ServerResponse): void {
  const json = (status: number, value: object, headers = {}) =>
    response
      .writeHead(status, { 'content-type': 'application/json', ...headers })
      .end(JSON.stringify(value));
  if (request.url === '/token') {
    tokenRequests.push(new URLSearchParams(body.toString()));
    return void json(tokenAnswer.status, tokenAnswer.body);
  }
  if (request.url === '/channels') return void json(200, channels);
  if (request.url?.startsWith('/upload') === true) {
    if (interfere(request, body, response)) return;
    opened.push({
      body: JSON.parse(body.toString()),
      authorization: request.headers.authorization,
    });
    received = Buffer.alloc(0);
    return void json(200, {}, { location: `${origin}/session` });
  }
  if (interfere(request, body, response)) return;
  const range = /^bytes (?:(\d+)-\d+|\*)\/(\d+)$/.exec(request.headers['content-range'] ?? '');
  if (range?.[1] !== undefined) {
    received = Buffer.concat([received.subarray(0, Number(range[1])), body]);
  }
  if (received.length === Number(range?.[2])) {
    return void json(201, { id: 'abc_123-XY', status: { privacyStatus: 'private' } });
  }
  response
    .writeHead(308, received.length === 0 ? {} : { range: `bytes=0-${received.length - 1}` })
    .end();
}

const endpoints = () => ({
  signIn: 'https://accounts.example/auth',
  token: `${origin}/token`,
  channels: `${origin}/channels`,
  upload: `${origin}/upload?uploadType=resumable`,
});

describe('YouTube upload', () => {
  const content = Buffer.alloc(18 * MEGABYTE, 'video-');

  function upload(signal = new AbortController().signal, refreshToken: string | null = 'refresh') {
    const storedPath = path.join(folder, 'video.mp4');
    writeFileSync(storedPath, content);
    return new YoutubeDeliveryTransport(endpoints()).sendDelivery(
      {
        deliveryId: 'delivery-1',
        config,
        rendered: renderMessage(config, texts),
        texts,
        files: [
          { field: 'video', fileName: 'v.mp4', size: content.length, sha256: 'x', storedPath },
        ],
        secrets: new Map([
          ['client_secret', 'secret'],
          ...(refreshToken === null ? [] : ([['refresh_token', refreshToken]] as const)),
        ]),
      },
      signal,
    );
  }

  it('sends the video in chunks with an explicit visibility', async () => {
    expect(await upload()).toEqual({
      kind: 'sent',
      detail: 'https://youtu.be/abc_123-XY (hiển thị: private)',
    });
    expect(received.equals(content)).toBe(true);
    expect(opened).toEqual([
      {
        authorization: 'Bearer access',
        body: {
          snippet: { title: 'Tin sáng', description: 'Mô tả', tags: ['tin', 'buổi sáng'] },
          status: {
            privacyStatus: 'private',
            selfDeclaredMadeForKids: false,
            containsSyntheticMedia: true,
          },
        },
      },
    ]);
  });

  it('goes on where the connection broke, also when only a part of a chunk arrived', async () => {
    let calls = 0;
    interfere = (request, body) => {
      if (request.url !== '/session') return false;
      calls += 1;
      if (calls !== 2) return false;
      received = Buffer.concat([received, body.subarray(0, MEGABYTE)]);
      request.socket.destroy();
      return true;
    };
    expect((await upload()).kind).toBe('sent');
    expect(received.equals(content)).toBe(true);
    expect(opened).toHaveLength(1);
  });

  it('does not take the video as lost when only the last answer was lost', async () => {
    let hasBroken = false;
    interfere = (request, body) => {
      const isLast = request.headers['content-range']?.startsWith('bytes 16777216-') === true;
      if (!isLast || hasBroken) return false;
      hasBroken = true;
      received = Buffer.concat([received, body]);
      request.socket.destroy();
      return true;
    };
    expect((await upload()).kind).toBe('sent');
  });

  it('is unsure only once the last chunk was sent', async () => {
    let brokenFrom = 'bytes 16777216-';
    let isBroken = false;
    interfere = (request) => {
      isBroken ||= request.headers['content-range']?.startsWith(brokenFrom) === true;
      if (isBroken) request.socket.destroy();
      return isBroken;
    };
    expect(await upload()).toMatchObject({ kind: 'unknown' });
    isBroken = false;
    brokenFrom = 'bytes 8388608-';
    expect(await upload()).toMatchObject({ kind: 'not_sent', retry: true });
  });

  it('starts over later when the session expired, and stops at once on shutdown', async () => {
    interfere = (request, _body, response) => {
      if (request.url !== '/session') return false;
      response.writeHead(404).end();
      return true;
    };
    expect(await upload()).toMatchObject({ kind: 'not_sent', retry: true });
    const shutdown = new AbortController();
    interfere = (request) => {
      if (request.url !== '/session') return false;
      shutdown.abort();
      return true;
    };
    expect(await upload(shutdown.signal)).toMatchObject({ kind: 'not_sent', retry: true });
  });

  it('explains refusals and does not repeat them', async () => {
    expect(await upload(undefined, null)).toMatchObject({ kind: 'not_sent', retry: false });
    interfere = (_request, _body, response) => {
      response
        .writeHead(403, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }));
      return true;
    };
    expect(await upload()).toEqual({
      kind: 'not_sent',
      retry: false,
      detail: 'Hết hạn mức YouTube API hôm nay. (HTTP 403 quotaExceeded)',
    });
    tokenAnswer = { status: 400, body: { error: 'invalid_grant' } };
    const refused = await upload();
    expect(refused).toMatchObject({ kind: 'not_sent', retry: false });
    expect(refused.detail).toContain('Kết nối lại');
  });

  it('never sends the token to another host', async () => {
    interfere = (request, _body, response) => {
      if (request.url === '/session') return false;
      response.writeHead(200, { location: 'https://evil.example/session' }).end();
      return true;
    };
    expect(await upload()).toMatchObject({ kind: 'not_sent', retry: false });
  });

  it('refuses titles YouTube would refuse', () => {
    const render = (changed: object) => () => renderMessage(config, { ...texts, ...changed });
    expect(render({ tieu_de: 'x'.repeat(101) })).toThrow('100');
    expect(render({ tieu_de: '<b>' })).toThrow('<');
    expect(render({ mo_ta: 'ế'.repeat(2_000) })).toThrow('5000 byte');
    expect(render({ the: Array(60).fill('mười ký tự').join(',') })).toThrow('500');
  });
});

describe('Google sign-in', () => {
  const client = { clientId: 'client.apps.googleusercontent.com', clientSecret: 'secret' };
  const logger = { warn: vi.fn() } as unknown as AppLogger;
  let account: GoogleOAuthAccount;
  let stored: object[];

  const start = async () => {
    stored = [];
    account = new GoogleOAuthAccount(endpoints(), logger);
    const url = new URL(await account.startSignIn(client, (connected) => stored.push(connected)));
    return url.searchParams;
  };
  const comeBack = async (query: URLSearchParams, answers: Record<string, string>) => {
    const url = `${query.get('redirect_uri') ?? ''}/?${new URLSearchParams(answers).toString()}`;
    const response = await fetch(url);
    return { status: response.status, text: await response.text() };
  };
  afterEach(() => account.onApplicationShutdown());

  it('stores the account of the user who agreed, once', async () => {
    const query = await start();
    expect(query.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(query.get('code_challenge_method')).toBe('S256');
    const state = query.get('state') ?? '';
    expect((await comeBack(query, { state: 'đoán', code: 'x' })).status).toBe(404);
    // "//" is no URL: it must not throw (that would end the whole app).
    expect((await fetch(`${query.get('redirect_uri')}//`)).status).toBe(404);
    expect((await comeBack(query, { state, code: 'ma' })).text).toContain('Đã kết nối');
    expect(stored).toEqual([{ refreshToken: 'refresh-moi', channelTitle: 'Kênh của tôi' }]);
    expect(tokenRequests[0]?.get('code_verifier')).toMatch(/^[\w-]{64}$/);
    await expect(comeBack(query, { state, code: 'ma' })).rejects.toThrow();
  });

  it('stores nothing when the user declines, unticks a permission or has no channel', async () => {
    let query = await start();
    const state = () => query.get('state') ?? '';
    expect((await comeBack(query, { state: state(), error: '<script>' })).text).not.toContain(
      '<script>',
    );
    tokenAnswer.body = { ...tokenAnswer.body, scope: 'openid' };
    query = await start();
    expect((await comeBack(query, { state: state(), code: 'x' })).text).toContain('chưa tick');
    tokenAnswer.body = {
      ...tokenAnswer.body,
      scope: 'https://www.googleapis.com/auth/youtube.upload',
    };
    channels = { items: [] };
    query = await start();
    expect((await comeBack(query, { state: state(), code: 'x' })).text).toContain('chưa có kênh');
    expect(stored).toEqual([]);
  });
});
