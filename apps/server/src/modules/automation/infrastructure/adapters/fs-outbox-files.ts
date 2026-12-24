import { createHash } from 'node:crypto';
import {
  constants,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { ValidationError } from '../../../../shared/errors/app-error';
import { APP_RUNTIME_CONFIG, type AppRuntimeConfig } from '../../../../app-runtime-config';
import { OUTBOX_ITEMS_FILE } from '../../../orchestration/application/ports/task-outbox.port';
import {
  resolveInsideWorktree,
  toWorktreeRelativePath,
} from '../../../orchestration/domain/workspace-paths';
import type { OutboxFiles } from '../../application/ports/delivery.ports';
import type { DeliveryFile } from '../../domain/repositories/delivery.repository';

const ITEMS_FILE_MAX_BYTES = 2 * 1024 * 1024;

@Injectable()
export class FsOutboxFiles implements OutboxFiles {
  private readonly deliveriesRoot: string;

  constructor(@Inject(APP_RUNTIME_CONFIG) runtimeConfig: AppRuntimeConfig) {
    this.deliveriesRoot = path.join(runtimeConfig.dataDirectory, 'deliveries');
  }

  readItemsFile(worktreePath: string, workDirectory: string): string | null {
    if (!existsSync(path.join(workDirectory, OUTBOX_ITEMS_FILE))) return null;
    const itemsPath = requireRegularFile(worktreePath, workDirectory, OUTBOX_ITEMS_FILE);
    if (statSync(itemsPath).size > ITEMS_FILE_MAX_BYTES) {
      throw refuse('items.json lớn quá 2 MB.');
    }
    return readFileSync(itemsPath, 'utf8');
  }

  async copyFile(input: {
    worktreePath: string;
    workDirectory: string;
    reportedPath: string;
    maxBytes: number;
    deliveryId: string;
    field: string;
  }): Promise<DeliveryFile> {
    const sourcePath = requireRegularFile(
      input.worktreePath,
      input.workDirectory,
      input.reportedPath,
    );
    const folder = path.join(this.deliveriesRoot, input.deliveryId);
    mkdirSync(folder, { recursive: true });
    const fileName = path.basename(sourcePath);
    const extension = /\.[A-Za-z0-9]{1,10}$/.exec(fileName)?.[0] ?? '';
    // Field names are safe identifiers (contracts).
    const storedPath = path.join(folder, `${input.field}${extension}`);
    if (statSync(sourcePath).size > input.maxBytes) throw tooLarge(fileName, input.maxBytes);
    await copyFile(sourcePath, storedPath, constants.COPYFILE_FICLONE);
    // The copy is what counts: the original may have grown meanwhile.
    const { size } = statSync(storedPath);
    if (size > input.maxBytes) throw tooLarge(fileName, input.maxBytes);
    return { field: input.field, fileName, size, sha256: await hashFile(storedPath), storedPath };
  }

  removeDeliveryFiles(deliveryIds: readonly string[]): void {
    for (const deliveryId of deliveryIds) {
      rmSync(path.join(this.deliveriesRoot, deliveryId), {
        recursive: true,
        force: true,
        maxRetries: 3,
      });
    }
  }
}

/** Symlinks out of the worktree, folders, pipes and devices are refused. */
function requireRegularFile(
  worktreePath: string,
  workDirectory: string,
  reportedPath: string,
): string {
  const relativePath = toWorktreeRelativePath(worktreePath, workDirectory, reportedPath);
  if (relativePath === null) {
    throw refuse(`File "${reportedPath.slice(0, 200)}" nằm ngoài thư mục làm việc.`);
  }
  const absolutePath = resolveInsideWorktree(worktreePath, relativePath, { mayBeMissing: true });
  if (!existsSync(absolutePath)) throw refuse(`Không tìm thấy file "${relativePath}".`);
  if (!statSync(absolutePath).isFile()) throw refuse(`"${relativePath}" không phải file thường.`);
  return absolutePath;
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function tooLarge(fileName: string, maxBytes: number): ValidationError {
  return refuse(`File "${fileName}" lớn quá ${Math.round(maxBytes / 1024 / 1024)} MB.`);
}

function refuse(message: string): ValidationError {
  return new ValidationError(message, { code: 'OUTBOX_INVALID' });
}
