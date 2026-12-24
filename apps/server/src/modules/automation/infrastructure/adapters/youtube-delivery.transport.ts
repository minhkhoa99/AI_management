import { openAsBlob } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import { YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN } from '@aiteam/contracts';
import { z } from 'zod';
import type {
  DeliveryOutcome,
  DeliveryTransport,
  OutgoingDelivery,
} from '../../application/ports/delivery.ports';
import { GOOGLE_ENDPOINTS, type GoogleEndpoints } from './google-endpoints';

/** YouTube wants multiples of 256 KB. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const CHUNK_TIMEOUT_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** Waits between attempts that brought no new byte across. */
export const UPLOAD_RETRY_WAITS = { delaysMs: [1_000, 2_000, 4_000, 8_000, 16_000, 32_000] };
/** An access token lives one hour; a long upload gets a new one in time. */
const ACCESS_TOKEN_USE_MS = 45 * 60_000;

const accessAnswerSchema = z.object({ access_token: z.string().min(1) });
const errorAnswerSchema = z.object({
  error: z.union([
    z.string(),
    z.object({ errors: z.array(z.object({ reason: z.string() })).default([]) }),
  ]),
});
const videoAnswerSchema = z.object({
  id: z.string().regex(/^[\w-]{1,40}$/),
  status: z.object({ privacyStatus: z.string() }).partial().optional(),
});

const REASON_TEXTS: Record<string, string> = {
  invalid_grant: 'Google không nhận đăng nhập đã lưu nữa: bấm Kết nối lại ở hành động.',
  invalid_client: 'Client ID hoặc Client secret không đúng.',
  quotaExceeded: 'Hết hạn mức YouTube API hôm nay.',
  uploadLimitExceeded: 'Kênh đã hết lượt tải lên hôm nay.',
  youtubeSignupRequired: 'Tài khoản Google này chưa có kênh YouTube.',
};

/** Nothing was created on YouTube: `retry` tells whether trying again can help. */
class NotUploadedError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
  }
}

/**
 * Uploads one video with YouTube's resumable protocol. A video exists only once YouTube has the
 * last byte, so until the last chunk is sent every failure is certain to have created nothing.
 */
@Injectable()
export class YoutubeDeliveryTransport implements DeliveryTransport {
  readonly kind = 'youtube';

  constructor(@Inject(GOOGLE_ENDPOINTS) private readonly endpoints: GoogleEndpoints) {}

  async sendDelivery(delivery: OutgoingDelivery, signal: AbortSignal): Promise<DeliveryOutcome> {
    const { rendered, files } = delivery;
    if (rendered.kind !== 'youtube') throw new Error('not a YouTube delivery');
    const file = files.find((candidate) => candidate.field === rendered.videoField);
    if (file === undefined || file.size === 0) {
      return notSent('Thiếu file video hoặc file rỗng.', false);
    }
    const video = await openAsBlob(file.storedPath);
    const progress = { lastChunkSent: false };
    try {
      const readAccessToken = this.createTokenReader(delivery, signal);
      const sessionUrl = await this.openUpload(rendered, video.size, readAccessToken, signal);
      const answer = await uploadChunks({ sessionUrl, video, readAccessToken, signal, progress });
      const { id, status } = videoAnswerSchema.parse(await answer.json());
      // What YouTube really set, which may be stricter than what was asked for.
      const privacy = status?.privacyStatus ?? 'không rõ';
      return { kind: 'sent', detail: `https://youtu.be/${id} (hiển thị: ${privacy})` };
    } catch (error) {
      if (error instanceof NotUploadedError) return notSent(error.message, error.retry);
      if (progress.lastChunkSent) {
        return {
          kind: 'unknown',
          detail: 'Đã gửi hết video nhưng không nhận được xác nhận: kiểm tra trong YouTube Studio.',
        };
      }
      return notSent(
        signal.aborted ? 'aiteam tắt khi đang tải lên.' : 'Mất kết nối khi đang tải lên.',
        true,
      );
    }
  }

  private createTokenReader(
    { config, secrets }: OutgoingDelivery,
    signal: AbortSignal,
  ): () => Promise<string> {
    if (config.kind !== 'youtube') throw new Error('not a YouTube action');
    const refreshToken = secrets.get(YOUTUBE_REFRESH_TOKEN);
    let current: { token: string; readAt: number } | null = null;
    return async () => {
      if (current !== null && Date.now() - current.readAt < ACCESS_TOKEN_USE_MS) {
        return current.token;
      }
      if (refreshToken === undefined) {
        throw new NotUploadedError('Hành động chưa kết nối với kênh YouTube.', false);
      }
      const response = await fetch(this.endpoints.token, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: secrets.get(YOUTUBE_CLIENT_SECRET) ?? '',
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (!response.ok) throw await describeRefusal(response);
      const { access_token: token } = accessAnswerSchema.parse(await response.json());
      current = { token, readAt: Date.now() };
      return token;
    };
  }

  private async openUpload(
    rendered: Extract<OutgoingDelivery['rendered'], { kind: 'youtube' }>,
    size: number,
    readAccessToken: () => Promise<string>,
    signal: AbortSignal,
  ): Promise<string> {
    const response = await fetch(`${this.endpoints.upload}&part=snippet,status`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      headers: {
        authorization: `Bearer ${await readAccessToken()}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(size),
        'x-upload-content-type': 'video/*',
      },
      body: JSON.stringify({
        snippet: {
          title: rendered.title,
          description: rendered.description,
          tags: rendered.tags,
        },
        status: {
          privacyStatus: rendered.privacyStatus,
          selfDeclaredMadeForKids: rendered.madeForKids,
          containsSyntheticMedia: rendered.containsSyntheticMedia,
        },
      }),
    });
    if (!response.ok) throw await describeRefusal(response);
    const location = response.headers.get('location') ?? '';
    // The access token goes along with every chunk: only to Google.
    if (!URL.canParse(location) || !this.isUploadHost(new URL(location))) {
      throw new NotUploadedError('YouTube trả về địa chỉ tải lên không hợp lệ.', false);
    }
    return location;
  }

  private isUploadHost(url: URL): boolean {
    return (
      url.origin === new URL(this.endpoints.upload).origin ||
      (url.protocol === 'https:' && url.hostname.endsWith('.googleapis.com'))
    );
  }
}

/** Resolves with YouTube's final answer. */
async function uploadChunks(upload: {
  sessionUrl: string;
  video: Blob;
  readAccessToken: () => Promise<string>;
  signal: AbortSignal;
  progress: { lastChunkSent: boolean };
}): Promise<Response> {
  const { video, signal, progress } = upload;
  const total = video.size;
  let offset = 0;
  let failures = 0;
  /** After a failure YouTube is asked how much it has, instead of sending again blindly. */
  let mustAskOffset = false;
  for (;;) {
    const end = Math.min(offset + CHUNK_BYTES, total);
    let response: Response | null = null;
    try {
      const authorization = `Bearer ${await upload.readAccessToken()}`;
      if (!mustAskOffset && end === total) progress.lastChunkSent = true;
      response = await fetch(upload.sessionUrl, {
        method: 'PUT',
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(CHUNK_TIMEOUT_MS)]),
        headers: {
          authorization,
          'content-range': mustAskOffset
            ? `bytes */${total}`
            : `bytes ${offset}-${end - 1}/${total}`,
        },
        body: mustAskOffset ? '' : video.slice(offset, end),
      });
    } catch (error) {
      if (signal.aborted || (error instanceof NotUploadedError && !progress.lastChunkSent)) {
        throw error;
      }
    }
    if (response?.status === 200 || response?.status === 201) return response;
    if (response?.status === 308) {
      await response.body?.cancel();
      const received = Math.min(readReceivedBytes(response), total);
      const hasAdvanced = received > offset;
      offset = received;
      // Bytes are missing, YouTube says so itself: no video exists yet.
      if (received < total) progress.lastChunkSent = false;
      mustAskOffset = received === total;
      if (hasAdvanced && !mustAskOffset) {
        failures = 0;
        continue;
      }
    } else if (response !== null && response.status < 500 && response.status !== 429) {
      if (progress.lastChunkSent) throw new Error(`upload answered ${response.status}`);
      // 404: the upload session expired; a new attempt starts a new one.
      if (response.status === 404) throw new NotUploadedError('Phiên tải lên đã hết hạn.', true);
      throw await describeRefusal(response);
    } else {
      await response?.body?.cancel();
      mustAskOffset = true;
    }
    const delay = UPLOAD_RETRY_WAITS.delaysMs[failures];
    if (delay === undefined) throw new Error('upload made no progress');
    failures += 1;
    await wait(delay, undefined, { signal });
  }
}

/** "Range: bytes=0-999" → 1000; no header: nothing arrived. */
function readReceivedBytes(response: Response): number {
  const last = /^bytes=0-(\d+)$/.exec(response.headers.get('range') ?? '')?.[1];
  return last === undefined ? 0 : Number(last) + 1;
}

async function describeRefusal(response: Response): Promise<NotUploadedError> {
  let reason = '';
  try {
    const { error } = errorAnswerSchema.parse(await response.json());
    reason = typeof error === 'string' ? error : (error.errors[0]?.reason ?? '');
  } catch {
    // Not the usual error document: the status says enough.
  }
  const code = `HTTP ${response.status}${/^\w{1,60}$/.test(reason) ? ` ${reason}` : ''}`;
  const text = Object.hasOwn(REASON_TEXTS, reason) ? REASON_TEXTS[reason] : 'YouTube từ chối.';
  return new NotUploadedError(
    `${text} (${code})`,
    response.status >= 500 || response.status === 429,
  );
}

const notSent = (detail: string, retry: boolean): DeliveryOutcome => ({
  kind: 'not_sent',
  retry,
  detail,
});
