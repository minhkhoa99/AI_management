import { Inject, Injectable } from '@nestjs/common';
import { TASK_REPOSITORY, type TaskRepository } from '../../domain/repositories/task.repository';
import { TASK_WORKSPACE, type TaskWorkspace } from '../ports/task-execution.ports';
import { TaskPreviewRegistry } from './task-preview-registry';
import { TaskRunRegistry } from './task-run-registry';

/**
 * Frees the disk space of a finished task and its subtasks: commits what is left on the kept
 * agent/<taskId> branch, then removes the worktree. The task stays; running it again recreates
 * the worktree from the branch.
 */
@Injectable()
export class ReleaseTaskWorkspaceUseCase {
  constructor(
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
    @Inject(TASK_WORKSPACE) private readonly taskWorkspace: TaskWorkspace,
    private readonly previewRegistry: TaskPreviewRegistry,
    private readonly runRegistry: TaskRunRegistry,
  ) {}

  async releaseTaskWorkspace(taskId: string): Promise<void> {
    for (const releasedTaskId of [...this.taskRepository.listSubtaskIds(taskId), taskId]) {
      await this.releaseWorktree(releasedTaskId);
    }
  }

  private async releaseWorktree(taskId: string): Promise<void> {
    if (!this.isReleasable(taskId)) return;
    await this.previewRegistry.stopPreviewAndWait(taskId);
    const worktreePath = this.taskRepository.findTaskById(taskId)?.toState().worktreePath ?? null;
    if (worktreePath === null) return;
    // A checkpoint that fails throws: the worktree is kept rather than losing work.
    await this.taskWorkspace.saveCheckpoint(worktreePath, 'aiteam: lưu mốc trước khi dọn');
    // The user may have sent the task back to work meanwhile.
    const task = this.taskRepository.findTaskById(taskId);
    if (task === undefined || !this.isReleasable(taskId)) return;
    task.forgetWorktree();
    this.taskRepository.updateTask(task);
    await this.taskWorkspace.removeTaskWorkspace(worktreePath);
  }

  private isReleasable(taskId: string): boolean {
    const task = this.taskRepository.findTaskById(taskId);
    return task !== undefined && task.isFinished && !this.runRegistry.isRunning(taskId);
  }
}
