import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { Inject, Injectable } from '@nestjs/common';
import {
  PROCESS_TERMINATOR,
  type ProcessTerminator,
} from '../../../../shared/runtime/process-termination';
import type {
  DeliveryOutcome,
  DeliveryTransport,
  OutgoingDelivery,
} from '../../application/ports/delivery.ports';

const COMMAND_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_TAIL_LENGTH = 2_000;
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
      const child = spawn(config.command, {
        cwd: homedir(),
        shell: true,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...environment },
      });
      const collect = (chunk: Buffer) => {
        output = (output + chunk.toString('utf8')).slice(-OUTPUT_TAIL_LENGTH);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      const stop = () => {
        if (child.pid !== undefined && child.exitCode === null) {
          this.processTerminator.terminateProcessTree(child.pid);
        }
      };
      const timer = setTimeout(stop, COMMAND_TIMEOUT_MS);
      signal.addEventListener('abort', stop, { once: true });
      const finish = (outcome: DeliveryOutcome) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        resolve(outcome);
      };
      child.once('error', (error) =>
        finish({
          kind: 'not_sent',
          retry: false,
          detail: `Không chạy được lệnh: ${error.message}`,
        }),
      );
      child.once('close', (exitCode) => {
        const detail = `Mã thoát ${exitCode ?? 'không rõ'}${output.trim() === '' ? '' : `: ${output.trim()}`}`;
        if (exitCode === 0) finish({ kind: 'sent', detail });
        else if (exitCode === NOT_SENT_EXIT_CODE) finish({ kind: 'not_sent', retry: true, detail });
        else finish({ kind: 'unknown', detail });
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
