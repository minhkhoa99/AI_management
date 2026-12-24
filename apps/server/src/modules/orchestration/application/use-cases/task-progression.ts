import path from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { KnowledgeLessonSource } from '@aiteam/contracts';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import type { Task } from '../../domain/entities/task';
import type { WorkflowStepState } from '../../domain/entities/workflow';
import { TASK_REPOSITORY, type TaskRepository } from '../../domain/repositories/task.repository';
import {
  WORKFLOW_REPOSITORY,
  type WorkflowRepository,
} from '../../domain/repositories/workflow.repository';
import { chooseOutputStep } from '../../domain/output-step';
import { decideNextStep } from '../../domain/step-progression';
import {
  TASK_EVENT_LOG,
  TASK_KNOWLEDGE,
  type TaskEventLog,
  type TaskKnowledge,
} from '../ports/task-execution.ports';
import { ApprovalRequests } from './approval-requests';

/** The steps a task follows, or null when it has no enforced workflow (free run). */
export interface TaskRoute {
  steps: readonly WorkflowStepState[];
  allowsSkipping: boolean;
  sensitiveActionsNeedApproval: boolean;
  allowAgentSubsteps: boolean;
}

/** Moves a task through its workflow once a step's gate has been evaluated. */
@Injectable()
export class TaskProgression {
  constructor(
    @Inject(TASK_REPOSITORY) private readonly taskRepository: TaskRepository,
    @Inject(WORKFLOW_REPOSITORY) private readonly workflowRepository: WorkflowRepository,
    @Inject(TASK_EVENT_LOG) private readonly eventLog: TaskEventLog,
    @Inject(TASK_KNOWLEDGE) private readonly knowledge: TaskKnowledge,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
    private readonly approvalRequests: ApprovalRequests,
  ) {}

  /** Steps and rules of the task's workflow; free run when absent, empty or not enforced. */
  resolveTaskRoute(workflowId: string | null): TaskRoute | null {
    const workflow =
      workflowId === null ? undefined : this.workflowRepository.findWorkflowById(workflowId);
    if (workflow === undefined) return null;
    const state = workflow.toState();
    if (!state.enforce || state.steps.length === 0) return null;
    return {
      steps: state.steps,
      allowsSkipping: !state.rules.noSkippingSteps,
      sensitiveActionsNeedApproval: state.rules.sensitiveActionsNeedApproval,
      allowAgentSubsteps: state.rules.allowAgentSubsteps,
    };
  }

  /** Rules of a workflow even when it is not enforced (sensitive actions still need approval). */
  readWorkflowRules(workflowId: string | null) {
    const workflow =
      workflowId === null ? undefined : this.workflowRepository.findWorkflowById(workflowId);
    return workflow?.toState().rules ?? null;
  }

  /**
   * Applies the gate result to the task (the caller saves it). A free run simply succeeds or
   * fails. `feedback` is handed to whoever works on the task next. A task handed off by another
   * department ends at its first failed gate: the verdict goes back to that department.
   * With a `lessonSource`, the feedback of a failed gate is kept as a lesson of the repository.
   * `decidedByUser`: the user judged the gate, so a finished task is not shown to them again.
   */
  applyGateResult(
    task: Task,
    passed: boolean,
    feedback: string | null,
    lessonSource: KnowledgeLessonSource | null = null,
    decidedByUser = false,
  ): void {
    if (!passed && lessonSource !== null && feedback !== null) {
      this.recordLesson(task, lessonSource, feedback);
    }
    const state = task.toState();
    if (!passed && this.isHandedOff(task)) {
      task.fail(feedback ?? 'Không đạt.');
      this.recordOutcome(task, 'task_failed', feedback, state.currentStepId, {
        reason: 'gate_rejected',
      });
      return;
    }
    const route = this.resolveTaskRoute(state.workflowId);
    if (route === null || state.currentStepId === null) {
      if (passed) {
        this.completeTask(task, feedback, false);
      } else {
        task.fail(feedback ?? 'Không đạt.');
        this.recordOutcome(task, 'task_failed', feedback, state.currentStepId);
      }
      return;
    }

    const decision = decideNextStep(route.steps, state.currentStepId, passed, state.stepAttempt);
    const stepName = (stepId: string | null) =>
      route.steps.find((step) => step.id === stepId)?.name ?? '';
    switch (decision.kind) {
      case 'advance':
        if (decision.nextStepId === null) {
          this.completeTask(task, null, decidedByUser);
        } else {
          // The next step may be someone else: an engine session is not carried over.
          task.forgetEngineSession(null);
          task.requeue({ stepId: decision.nextStepId, retriesUsed: 0 });
          this.recordOutcome(
            task,
            'step_passed',
            `Sang bước "${stepName(decision.nextStepId)}".`,
            state.currentStepId,
          );
        }
        return;
      case 'retry_step':
        if (feedback !== null) task.addFeedback(feedback);
        task.requeue({
          stepId: state.currentStepId,
          retriesUsed: state.stepAttempt + 1,
          note: `Thử lại bước "${stepName(state.currentStepId)}" (lần ${state.stepAttempt + 1}).`,
        });
        this.recordOutcome(task, 'step_retried', feedback, state.currentStepId);
        return;
      case 'return_to_step':
        if (feedback !== null) task.addFeedback(feedback);
        task.forgetEngineSession(null);
        task.requeue({
          stepId: decision.stepId,
          retriesUsed: 0,
          note: `Quay lại bước "${stepName(decision.stepId)}".`,
        });
        this.recordOutcome(task, 'step_returned', feedback, state.currentStepId);
        return;
      case 'stop':
        task.fail(feedback === null ? decision.reason : `${decision.reason} ${feedback}`);
        // "Dừng và báo quản lý": the failure is on the board and in the task log.
        this.recordOutcome(task, 'task_failed', decision.reason, state.currentStepId);
        return;
    }
  }

  /** The user accepted the result of a scheduled task. */
  acceptFinalReview(task: Task): void {
    task.succeed();
    this.recordOutcome(task, 'task_succeeded', null, task.currentStepId);
  }

  /** The user rejected the result of a scheduled task: the step that made it runs again. */
  returnForRework(task: Task, feedback: string, isLesson: boolean): void {
    if (isLesson) this.recordLesson(task, 'user_review', feedback);
    const state = task.toState();
    const route = this.resolveTaskRoute(state.workflowId);
    const step = route === null ? undefined : chooseOutputStep(route.steps, state.outputStepId);
    task.addFeedback(feedback);
    // The step may be someone else's: an engine session is not carried over.
    if (step !== undefined) task.forgetEngineSession(null);
    task.requeue({ stepId: step?.id ?? null, retriesUsed: 0, note: 'Bạn yêu cầu làm lại.' });
    this.recordOutcome(task, 'step_returned', feedback, state.currentStepId);
  }

  /** All work is done: a scheduled task under final review waits for the user first. */
  private completeTask(task: Task, detail: string | null, decidedByUser: boolean): void {
    if (task.reviewPolicy === 'final_review' && !decidedByUser) {
      const report = this.eventLog.listStepReports(task.id).at(-1);
      this.approvalRequests.requestApproval(task, {
        kind: 'final_review',
        summary: 'Lịch đã chạy xong: chờ bạn duyệt kết quả',
        request: report?.summary ?? 'Duyệt để hoàn thành task.',
        step: null,
        agent:
          report === undefined || report.agentId === null
            ? null
            : { id: report.agentId, name: report.agentName },
      });
      return;
    }
    const stepId = task.currentStepId;
    task.succeed();
    this.recordOutcome(task, 'task_succeeded', detail, stepId);
  }

  /** Knowledge is extra: a lesson that cannot be saved is skipped (its text is never logged). */
  recordLesson(task: Task, source: KnowledgeLessonSource, body: string): void {
    const { repositoryRoot, workingDirectory } = task.toState();
    if (repositoryRoot === null) return;
    try {
      this.knowledge.recordLesson({
        projectKey: repositoryRoot,
        departmentId: task.departmentId,
        sourceTaskId: task.id,
        source,
        body,
        agentDirectory: agentDirectoryOf(repositoryRoot, workingDirectory),
      });
    } catch (error) {
      this.logger.warn({ err: error, taskId: task.id }, 'lesson not recorded');
    }
  }

  private isHandedOff(task: Task): boolean {
    if (task.parentTaskId === null) return false;
    const parent = this.taskRepository.findTaskById(task.parentTaskId);
    return parent !== undefined && parent.departmentId !== task.departmentId;
  }

  /** `stepId` is the step whose gate was evaluated (not the next one); null on a free run. */
  private recordOutcome(
    task: Task,
    kind: string,
    detail: string | null,
    stepId: string | null,
    extra: Record<string, unknown> = {},
  ): void {
    this.eventLog.recordTaskEvent({
      taskId: task.id,
      agentId: task.assigneeAgentId,
      kind,
      payload: { detail, stepId, ...extra },
    });
  }
}

/** The agent's folder relative to the repository root, as the worktree places it; null outside. */
function agentDirectoryOf(repositoryRoot: string, workingDirectory: string | null): string | null {
  if (workingDirectory === null) return null;
  const relative = path.relative(repositoryRoot, workingDirectory);
  return relative.startsWith('..') || path.isAbsolute(relative) ? null : relative;
}
