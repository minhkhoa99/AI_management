import { Inject, Injectable } from '@nestjs/common';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { ReleaseTaskWorkspaceUseCase } from './release-task-workspace.use-case';

/** Worktrees of older finished tasks of one schedule or step are removed; tasks and branches stay. */
export const KEPT_TASK_WORKSPACES = 20;

@Injectable()
export class OldTaskWorkspaces {
  constructor(
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly releaseTaskWorkspaceUseCase: ReleaseTaskWorkspaceUseCase,
  ) {}

  /** Never rejects: a folder that cannot be removed is tried again after the next task. */
  async releaseOldWorkspaces(
    listTaskIdsToRelease: (keptTasks: number) => readonly string[],
  ): Promise<void> {
    try {
      for (const taskId of listTaskIdsToRelease(KEPT_TASK_WORKSPACES)) {
        await this.releaseOldWorkspace(taskId);
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'old task workspaces not listed');
    }
  }

  private async releaseOldWorkspace(taskId: string): Promise<void> {
    try {
      await this.releaseTaskWorkspaceUseCase.releaseTaskWorkspace(taskId);
    } catch (error) {
      this.logger.warn({ err: error, taskId }, 'old task workspace not released');
    }
  }
}
