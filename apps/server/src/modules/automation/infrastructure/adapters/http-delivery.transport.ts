import { openAsBlob } from 'node:fs';
import { Injectable } from '@nestjs/common';
import { splitActionUrl } from '@aiteam/contracts';
import type {
  DeliveryOutcome,
  DeliveryTransport,
  OutgoingDelivery,
} from '../../application/ports/delivery.ports';
import { encodeForUrl, mapJsonStrings, revealSecrets } from '../../domain/rendered-message';

const HTTP_TIMEOUT_MS = 60_000;
const RESPONSE_READ_LIMIT = 4_000;

/** Failed before anything could be sent: name not found, nobody listening, no route. */
const NOT_CONNECTED_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);
/** The server's certificate was refused: the request was never written, trying again is useless. */
const CERTIFICATE_CODES =
  /^(ERR_TLS_|CERT_|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED|UNABLE_TO_(VERIFY|GET))/;

@Injectable()
export class HttpDeliveryTransport implements DeliveryTransport {
  readonly kind = 'http';

  async sendDelivery(delivery: OutgoingDelivery, signal: AbortSignal): Promise<DeliveryOutcome> {
    const { config, rendered, secrets } = delivery;
    if (config.kind !== 'http' || rendered.kind !== 'http') throw new Error('not an HTTP delivery');
    const origin = splitActionUrl(config.url)?.origin ?? '';
    const url = new URL(
      origin + revealSecrets(rendered.pathAndQuery, secrets, (secret) => encodeForUrl(secret)),
    );
    if (url.origin !== origin) throw new Error('the URL left its host');
    const headers = new Headers();
    for (const header of rendered.headers) {
      const value = revealSecrets(header.value, secrets);
      if (!/^[\t\x20-\x7e]*$/.test(value)) {
        const detail = `Bí mật trong header ${header.name} có ký tự không dùng được.`;
        return { kind: 'not_sent', retry: false, detail };
      }
      headers.append(header.name, value);
    }
    const body = await buildBody(delivery, headers);

    let response: Response;
    try {
      response = await fetch(url, {
        method: rendered.method,
        headers,
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_TIMEOUT_MS)]),
        ...(body === undefined ? {} : { body }),
      });
    } catch (error) {
      return describeFetchFailure(error);
    }
    const answer = await readAnswer(response);
    const detail = `HTTP ${response.status}${answer === '' ? '' : `: ${answer}`}`;
    if (response.ok) {
      // Slack and Telegram style: 200 with {"ok": false} means the message was refused.
      return /^\s*\{[^{]*"ok"\s*:\s*false/.test(answer)
        ? { kind: 'not_sent', retry: false, detail }
        : { kind: 'sent', detail };
    }
    if (response.status === 429) return { kind: 'not_sent', retry: true, detail };
    if (response.status >= 400 && response.status < 500) {
      return { kind: 'not_sent', retry: false, detail };
    }
    return {
      kind: 'unknown',
      detail: response.status < 400 ? `${detail} (chuyển hướng, không đi theo)` : detail,
    };
  }
}

async function buildBody(
  { rendered, secrets, files }: OutgoingDelivery,
  headers: Headers,
): Promise<string | URLSearchParams | FormData | undefined> {
  if (rendered.kind !== 'http') return undefined;
  const { body } = rendered;
  switch (body.kind) {
    case 'none':
      return undefined;
    case 'json':
      if (!headers.has('content-type')) headers.set('content-type', 'application/json');
      return JSON.stringify(mapJsonStrings(body.value, (text) => revealSecrets(text, secrets)));
    case 'form':
      return new URLSearchParams(
        body.fields.map(({ name, value }): [string, string] => [
          name,
          revealSecrets(value, secrets),
        ]),
      );
    case 'multipart': {
      // The boundary belongs to the body: a content type of the user would break it.
      headers.delete('content-type');
      const form = new FormData();
      for (const { name, value, fileField } of body.fields) {
        if (fileField === null) {
          form.append(name, revealSecrets(value, secrets));
          continue;
        }
        const file = files.find((candidate) => candidate.field === fileField);
        // An optional file the agent left out: no part.
        if (file !== undefined) form.append(name, await openAsBlob(file.storedPath), file.fileName);
      }
      return form;
    }
  }
}

function describeFetchFailure(error: unknown): DeliveryOutcome {
  const cause = (error as { cause?: { code?: unknown; syscall?: unknown } }).cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  if (NOT_CONNECTED_CODES.has(code) || cause?.syscall === 'connect') {
    return { kind: 'not_sent', retry: true, detail: `Không kết nối được máy chủ (${code})` };
  }
  if (CERTIFICATE_CODES.test(code)) {
    return { kind: 'not_sent', retry: false, detail: `Chứng chỉ máy chủ không hợp lệ (${code})` };
  }
  return {
    kind: 'unknown',
    detail:
      (error as Error).name === 'TimeoutError'
        ? 'Hết giờ chờ máy chủ trả lời'
        : `Mất kết nối khi đang gửi${code === '' ? '' : ` (${code})`}`,
  };
}

/** The first part of the answer; an answer that breaks off does not change the outcome. */
async function readAnswer(response: Response): Promise<string> {
  let text = '';
  const decoder = new TextDecoder();
  try {
    for await (const chunk of response.body ?? []) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      if (text.length >= RESPONSE_READ_LIMIT) break;
    }
  } catch {
    // The status line already said how it went.
  }
  return text.slice(0, RESPONSE_READ_LIMIT);
}
