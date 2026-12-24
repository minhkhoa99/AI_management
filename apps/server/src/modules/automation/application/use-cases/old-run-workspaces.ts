import { Inject, Injectable } from '@nestjs/common';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import { ReleaseTaskWorkspaceUseCase } from '../../../orchestration/application/use-cases/release-task-workspace.use-case';
import {
  SCHEDULE_REPOSITORY,
  type ScheduleRepository,
} from '../../domain/repositories/schedule.repository';

/** Worktrees of older finished runs are removed; their tasks and branches stay. */
export const KEPT_RUN_WORKSPACES = 20;

@Injectable()
export class OldRunWorkspaces {
  constructor(
    @Inject(SCHEDULE_REPOSITORY) private readonly scheduleRepository: ScheduleRepository,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly releaseTaskWorkspaceUseCase: ReleaseTaskWorkspaceUseCase,
  ) {}

  /** Never rejects: a folder that cannot be removed is tried again after the next run. */
  async releaseOldWorkspaces(scheduleId: string): Promise<void> {
    try {
      for (const taskId of this.scheduleRepository.listTaskIdsToRelease(
        scheduleId,
        KEPT_RUN_WORKSPACES,
      )) {
        await this.releaseOldWorkspace(scheduleId, taskId);
      }
    } catch (error) {
      this.logger.warn({ err: error, scheduleId }, 'old run workspaces not listed');
    }
  }

  private async releaseOldWorkspace(scheduleId: string, taskId: string): Promise<void> {
    try {
      await this.releaseTaskWorkspaceUseCase.releaseTaskWorkspace(taskId);
    } catch (error) {
      this.logger.warn({ err: error, scheduleId, taskId }, 'old run workspace not released');
    }
  }
}
