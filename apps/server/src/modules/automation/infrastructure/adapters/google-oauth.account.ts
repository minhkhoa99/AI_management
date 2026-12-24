import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { z } from 'zod';
import { AppError, ValidationError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import type {
  ConnectedAccount,
  GoogleAccount,
  GoogleClient,
} from '../../application/ports/google-account.port';
import { GOOGLE_ENDPOINTS, type GoogleEndpoints } from './google-endpoints';

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
/** To show which channel receives the videos. */
const READ_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

const tokenAnswerSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  scope: z.string(),
});
const channelAnswerSchema = z.object({
  items: z.array(z.object({ snippet: z.object({ title: z.string() }) })).default([]),
});

/**
 * Google sign-in for desktop apps: the answer comes to a listener of its own on 127.0.0.1, open
 * for one sign-in. (The UI's session cookie is SameSite=Strict, so a redirect from Google could
 * not reach /api; and /api stays closed to everything without that cookie.)
 */
@Injectable()
export class GoogleOAuthAccount implements GoogleAccount, OnApplicationShutdown {
  private listener: Server | null = null;

  constructor(
    @Inject(GOOGLE_ENDPOINTS) private readonly endpoints: GoogleEndpoints,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  onApplicationShutdown(): void {
    this.closeListener(this.listener);
  }

  async startSignIn(
    client: GoogleClient,
    storeAccount: (account: ConnectedAccount) => void,
  ): Promise<string> {
    // One sign-in at a time: a new one replaces the one the user gave up.
    this.closeListener(this.listener);
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(48).toString('base64url');
    let redirectUri = '';

    const listener = createServer((request, response) => {
      // "//" and the like do not parse: anybody may send them, nothing here may throw.
      const target = request.url ?? '/';
      const url = URL.canParse(target, redirectUri) ? new URL(target, redirectUri) : null;
      // Anything else that reaches the port (favicon, another page guessing) changes nothing.
      if (
        request.method !== 'GET' ||
        url?.pathname !== '/' ||
        url.searchParams.get('state') !== state
      ) {
        answerPage(response, 404, 'Yêu cầu không hợp lệ.');
        return;
      }
      this.closeListener(listener);
      const code = url.searchParams.get('code');
      if (code === null) {
        answerPage(response, 200, 'Bạn chưa cấp quyền nên chưa kết nối.');
        return;
      }
      this.exchangeCode({ client, code, codeVerifier, redirectUri })
        .then((account) => {
          storeAccount(account);
          answerPage(response, 200, 'Đã kết nối. Đóng tab này và quay lại AI Team.');
        })
        .catch((error: unknown) => {
          const isExpected = error instanceof AppError;
          if (!isExpected) this.logger.warn({ err: error }, 'google sign-in failed');
          answerPage(
            response,
            200,
            isExpected ? error.message : 'Không kết nối được với Google. Thử lại sau.',
          );
        });
    });
    this.listener = listener;
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    redirectUri = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    const timer = setTimeout(() => this.closeListener(listener), SIGN_IN_TIMEOUT_MS);
    timer.unref();
    listener.once('close', () => clearTimeout(timer));

    const signInUrl = new URL(this.endpoints.signIn);
    signInUrl.search = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: `${UPLOAD_SCOPE} ${READ_SCOPE}`,
      state,
      code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
      access_type: 'offline',
      // Always asks, so a new refresh token comes even when this app was allowed before.
      prompt: 'consent select_account',
    }).toString();
    return signInUrl.toString();
  }

  private async exchangeCode(input: {
    client: GoogleClient;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<ConnectedAccount> {
    const response = await fetch(this.endpoints.token, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: new URLSearchParams({
        client_id: input.client.clientId,
        client_secret: input.client.clientSecret,
        code: input.code,
        code_verifier: input.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: input.redirectUri,
      }),
    });
    // The answer may quote what was sent: only the status is reported.
    if (!response.ok) {
      throw refuse(
        `Google từ chối (HTTP ${response.status}). Kiểm tra Client ID và Client secret.`,
      );
    }
    const tokens = tokenAnswerSchema.parse(await response.json());
    // On Google's page each permission can be unticked.
    if (!tokens.scope.split(' ').includes(UPLOAD_SCOPE)) {
      throw refuse('Bạn chưa tick quyền tải video lên. Kết nối lại và tick đủ các quyền.');
    }
    return {
      refreshToken: tokens.refresh_token,
      channelTitle: await this.readChannelTitle(tokens.access_token),
    };
  }

  private async readChannelTitle(accessToken: string): Promise<string> {
    const response = await fetch(this.endpoints.channels, {
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      throw refuse(
        `Không đọc được kênh YouTube (HTTP ${response.status}). Kiểm tra đã bật YouTube Data API v3 và tick đủ các quyền.`,
      );
    }
    const channel = channelAnswerSchema.parse(await response.json()).items[0];
    if (channel === undefined) throw refuse('Tài khoản Google này chưa có kênh YouTube.');
    return channel.snippet.title.slice(0, 200);
  }

  private closeListener(listener: Server | null): void {
    // Open answers still finish; no new connection is taken.
    listener?.close();
    if (this.listener === listener) this.listener = null;
  }
}

/** `message` is always one of the texts above, never something from the request. */
function answerPage(response: ServerResponse, status: number, message: string): void {
  response
    .writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      connection: 'close',
    })
    .end(`<!doctype html><meta charset="utf-8"><title>AI Team</title><p>${message}</p>`);
}

function refuse(message: string): ValidationError {
  return new ValidationError(message, { code: 'YOUTUBE_CONNECTION_FAILED' });
}
