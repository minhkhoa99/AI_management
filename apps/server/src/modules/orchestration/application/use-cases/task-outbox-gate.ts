import { Injectable } from '@nestjs/common';
import type { Task } from '../../domain/entities/task';
import { chooseOutputStep } from '../../domain/output-step';
import type { OutboxResult, TaskOutbox } from '../ports/task-outbox.port';
import { TaskProgression } from './task-progression';

/**
 * Lets the automation module (which depends on this one) see the turns that make the result of a
 * scheduled task: only those are asked for something to send, never a subtask or a handoff.
 */
@Injectable()
export class TaskOutboxGate {
  private taskOutbox: TaskOutbox | null = null;

  constructor(private readonly progression: TaskProgression) {}

  connectOutbox(taskOutbox: TaskOutbox): void {
    this.taskOutbox = taskOutbox;
  }

  /** What to tell the agent working on `stepId` (null: no workflow); null: nothing to send. */
  describeForTurn(task: Task, stepId: string | null): string | null {
    return this.makesResult(task, stepId)
      ? (this.taskOutbox?.describeOutbox(task.id) ?? null)
      : null;
  }

  /** Whether the folder must be emptied before this turn (see TaskOutbox.openOutbox). */
  openForTurn(taskId: string): boolean {
    return this.taskOutbox?.openOutbox(taskId) ?? false;
  }

  collectsAfterTurn(task: Task): boolean {
    const { worktreePath, currentStepId } = task.toState();
    return worktreePath !== null && this.describeForTurn(task, currentStepId) !== null;
  }

  /** null when this turn has nothing to hand over. */
  async collectAfterTurn(task: Task, workDirectory: string | null): Promise<OutboxResult | null> {
    const { worktreePath } = task.toState();
    if (worktreePath === null || this.taskOutbox === null) return null;
    if (!this.collectsAfterTurn(task)) return null;
    return this.taskOutbox.collectOutbox({
      taskId: task.id,
      worktreePath,
      workDirectory: workDirectory ?? worktreePath,
    });
  }

  private makesResult(task: Task, stepId: string | null): boolean {
    const state = task.toState();
    if (state.parentTaskId !== null || state.reviewPolicy === null) return false;
    const route = this.progression.resolveTaskRoute(state.workflowId);
    return route === null || chooseOutputStep(route.steps, state.outputStepId)?.id === stepId;
  }
}
