import { readFile } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import type {
  DeliveryOutcome,
  DeliveryTransport,
  OutgoingDelivery,
} from '../../application/ports/delivery.ports';

const SMTP_TIMEOUT_MS = 30_000;
const SMTP_IDLE_TIMEOUT_MS = 60_000;

/**
 * Drives the SMTP connection step by step instead of using a nodemailer transport: only then is it
 * certain whether an error came before the message was handed over (safe to try again) or during
 * it (it may have arrived).
 */
@Injectable()
export class SmtpDeliveryTransport implements DeliveryTransport {
  readonly kind = 'email';

  async sendDelivery(delivery: OutgoingDelivery, signal: AbortSignal): Promise<DeliveryOutcome> {
    const { config, rendered, secrets, files, deliveryId } = delivery;
    if (config.kind !== 'email' || rendered.kind !== 'email') throw new Error('not an email');
    const message = await new MailComposer({
      from: { name: config.fromName, address: config.from },
      to: rendered.to.map((address) => ({ name: '', address })),
      subject: rendered.subject,
      text: rendered.text,
      messageId: `<${deliveryId}@${config.from.split('@')[1] ?? 'localhost'}>`,
      attachments: await Promise.all(
        files.map(async (file) => ({
          filename: file.fileName,
          content: await readFile(file.storedPath),
        })),
      ),
      // Content comes only from the values above, never from a path or URL inside them.
      disableFileAccess: true,
      disableUrlAccess: true,
    })
      .compile()
      .build();

    const connection = new SMTPConnection({
      host: config.host,
      port: config.port,
      secure: config.security === 'tls',
      requireTLS: config.security === 'starttls',
      ignoreTLS: config.security === 'none',
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_IDLE_TIMEOUT_MS,
      logger: false,
    });
    const close = () => connection.close();
    signal.addEventListener('abort', close, { once: true });
    try {
      try {
        await callSmtp(connection, signal, (done) => connection.connect(done));
        const password = secrets.get('password');
        if (config.username !== '') {
          await callSmtp(connection, signal, (done) =>
            connection.login({ user: config.username, pass: password ?? '' }, done),
          );
        }
      } catch (error) {
        const code = responseCodeOf(error);
        return {
          kind: 'not_sent',
          retry: code === null || code < 500,
          detail: `Không vào được máy chủ email: ${describeSmtpError(error)}`,
        };
      }
      try {
        const result = await callSmtp<{ response: string; rejected: string[] }>(
          connection,
          signal,
          (done) => connection.send({ from: config.from, to: rendered.to }, message, done),
        );
        const refused = result?.rejected ?? [];
        return {
          kind: 'sent',
          detail: `${result?.response ?? 'Máy chủ đã nhận'}${refused.length === 0 ? '' : ` (từ chối: ${refused.join(', ')})`}`,
        };
      } catch (error) {
        const code = responseCodeOf(error);
        // The server answered no: it did not take the message. Silence proves nothing.
        return code === null
          ? { kind: 'unknown', detail: `Mất liên lạc khi đang gửi: ${describeSmtpError(error)}` }
          : { kind: 'not_sent', retry: code < 500, detail: describeSmtpError(error) };
      }
    } finally {
      signal.removeEventListener('abort', close);
      connection.quit();
      connection.close();
    }
  }
}

/** One callback step; an error event or a closed connection ends it as well. */
function callSmtp<Result = unknown>(
  connection: SMTPConnection,
  signal: AbortSignal,
  startStep: (done: (error?: Error | null, result?: Result) => void) => void,
): Promise<Result | undefined> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error | null, result?: Result) => {
      connection.removeListener('end', onEnd);
      signal.removeEventListener('abort', onEnd);
      if (error) reject(error);
      else resolve(result);
    };
    const onEnd = () => finish(new Error('kết nối đã đóng'));
    // Stays attached: a late socket error must not become an uncaught exception.
    connection.on('error', finish);
    connection.once('end', onEnd);
    signal.addEventListener('abort', onEnd, { once: true });
    if (signal.aborted) onEnd();
    else startStep(finish);
  });
}

function responseCodeOf(error: unknown): number | null {
  const code = (error as { responseCode?: unknown }).responseCode;
  return typeof code === 'number' && code >= 400 ? code : null;
}

function describeSmtpError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
