import { Inject, Injectable } from '@nestjs/common';
import type { Task } from '../../domain/entities/task';
import { chooseOutputStep } from '../../domain/output-step';
import { TASK_REPOSITORY, type TaskRepository } from '../../domain/repositories/task.repository';
import type { OutboxResult, TaskOutbox } from '../ports/task-outbox.port';
import { TaskProgression } from './task-progression';

/**
 * Lets the modules that create tasks (they depend on this one) see the turns that make the result:
 * only those are asked for something to hand over, never a subtask or a handoff.
 */
@Injectable()
export class TaskOutboxGate {
  /** The last one connected is asked first. */
  private readonly outboxes: TaskOutbox[] = [];

  constructor(
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
    private readonly progression: TaskProgression,
  ) {}

  connectOutbox(taskOutbox: TaskOutbox): void {
    this.outboxes.unshift(taskOutbox);
  }

  /** For every turn and review; subtasks and handoffs get what their first parent was given. */
  describeInput(task: Task): string | null {
    let root = task;
    for (let parent: Task | undefined = task; parent !== undefined;) {
      root = parent;
      const { parentTaskId } = parent.toState();
      parent = parentTaskId === null ? undefined : this.taskRepository.findTaskById(parentTaskId);
    }
    return this.findOutbox(root.id)?.describeInput(root.id) ?? null;
  }

  /** What to tell the agent working on `stepId` (null: no workflow); null: nothing to send. */
  describeForTurn(task: Task, stepId: string | null): string | null {
    return this.makesResult(task, stepId)
      ? (this.findOutbox(task.id)?.describeOutbox(task.id) ?? null)
      : null;
  }

  /** Whether the folder must be emptied before this turn (see TaskOutbox.openOutbox). */
  openForTurn(taskId: string): boolean {
    return this.findOutbox(taskId)?.openOutbox(taskId) ?? false;
  }

  collectsAfterTurn(task: Task): boolean {
    const { worktreePath, currentStepId } = task.toState();
    return worktreePath !== null && this.describeForTurn(task, currentStepId) !== null;
  }

  /** null when this turn has nothing to hand over. */
  async collectAfterTurn(task: Task, workDirectory: string | null): Promise<OutboxResult | null> {
    const { worktreePath } = task.toState();
    const taskOutbox = this.findOutbox(task.id);
    if (worktreePath === null || taskOutbox === undefined) return null;
    if (!this.collectsAfterTurn(task)) return null;
    return taskOutbox.collectOutbox({
      taskId: task.id,
      worktreePath,
      workDirectory: workDirectory ?? worktreePath,
    });
  }

  private findOutbox(taskId: string): TaskOutbox | undefined {
    return this.outboxes.find((taskOutbox) => taskOutbox.ownsTask(taskId));
  }

  private makesResult(task: Task, stepId: string | null): boolean {
    const state = task.toState();
    if (state.parentTaskId !== null || state.reviewPolicy === null) return false;
    const route = this.progression.resolveTaskRoute(state.workflowId);
    return route === null || chooseOutputStep(route.steps, state.outputStepId)?.id === stepId;
  }
}
