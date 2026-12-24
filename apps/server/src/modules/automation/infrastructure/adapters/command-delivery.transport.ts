import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { Inject, Injectable } from '@nestjs/common';
import {
  PROCESS_TERMINATOR,
  type ProcessTerminator,
} from '../../../../shared/runtime/process-termination';
import { maskSecretValues } from '../../domain/rendered-message';
import type {
  DeliveryOutcome,
  DeliveryTransport,
  OutgoingDelivery,
} from '../../application/ports/delivery.ports';

const COMMAND_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_TAIL_LENGTH = 2_000;
const OUTPUT_KEPT_LENGTH = 64_000;
/** Wait for the last output after the script ended, and for a stopped one to end. */
const OUTPUT_GRACE_MS = 1_000;
const STOP_GRACE_MS = 5_000;
/** Exit code by which the user's script says that nothing was sent. */
export const NOT_SENT_EXIT_CODE = 10;

/**
 * The command is written by the user, like the test command, so it runs through the shell. What
 * the agent wrote reaches it only as JSON on stdin; secrets are environment variables.
 */
@Injectable()
export class CommandDeliveryTransport implements DeliveryTransport {
  readonly kind = 'command';

  constructor(@Inject(PROCESS_TERMINATOR) private readonly processTerminator: ProcessTerminator) {}

  sendDelivery(delivery: OutgoingDelivery, signal: AbortSignal): Promise<DeliveryOutcome> {
    const { config, secrets, texts, files, deliveryId } = delivery;
    if (config.kind !== 'command') throw new Error('not a command');
    const environment = Object.fromEntries(
      [...secrets].map(([name, value]) => [`AITEAM_SECRET_${name.toUpperCase()}`, value]),
    );
    return new Promise((resolve) => {
      let output = '';
      let isCut = false;
      const child = spawn(config.command, {
        cwd: homedir(),
        shell: true,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...environment },
      });
      const collect = (chunk: Buffer) => {
        output += chunk.toString('utf8');
        isCut ||= output.length > OUTPUT_KEPT_LENGTH;
        output = output.slice(-OUTPUT_KEPT_LENGTH);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);

      let graceTimer: NodeJS.Timeout | undefined;
      const finish = (outcome: DeliveryOutcome) => {
        clearTimeout(timer);
        clearTimeout(graceTimer);
        signal.removeEventListener('abort', stop);
        // A program the script left behind may hold the pipes: they are not waited for.
        child.stdout.destroy();
        child.stderr.destroy();
        resolve(outcome);
      };
      const finishWithExitCode = (exitCode: number | null) => {
        // A secret cut in two at the start could no longer be recognised: that part is dropped.
        const longestSecret = Math.max(0, ...[...secrets.values()].map((one) => one.length * 9));
        const tail = maskSecretValues(output, secrets)
          .slice(isCut ? longestSecret : 0)
          .slice(-OUTPUT_TAIL_LENGTH)
          .trim();
        const detail = `Mã thoát ${exitCode ?? 'không rõ'}${tail === '' ? '' : `: ${tail}`}`;
        if (exitCode === 0) finish({ kind: 'sent', detail });
        else if (exitCode === NOT_SENT_EXIT_CODE) finish({ kind: 'not_sent', retry: true, detail });
        else finish({ kind: 'unknown', detail });
      };
      const stop = () => {
        if (child.pid !== undefined && child.exitCode === null) {
          this.processTerminator.terminateProcessTree(child.pid);
        }
        // Whatever happens to the process, sending goes on (and the app can close).
        graceTimer ??= setTimeout(() => finishWithExitCode(null), STOP_GRACE_MS);
      };
      const timer = setTimeout(stop, COMMAND_TIMEOUT_MS);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      child.once('error', (error) =>
        finish({
          kind: 'not_sent',
          retry: false,
          detail: `Không chạy được lệnh: ${error.message}`,
        }),
      );
      // "exit" decides; "close" only tells that the last output is in.
      child.once('exit', (exitCode) => {
        clearTimeout(graceTimer);
        graceTimer = setTimeout(() => finishWithExitCode(exitCode), OUTPUT_GRACE_MS);
        child.once('close', () => finishWithExitCode(exitCode));
      });
      // A script that does not read stdin closes the pipe early: not an error.
      child.stdin.on('error', () => undefined);
      child.stdin.end(
        JSON.stringify({
          deliveryId,
          fields: texts,
          files: Object.fromEntries(files.map((file) => [file.field, file.storedPath])),
        }),
      );
    });
  }
}
