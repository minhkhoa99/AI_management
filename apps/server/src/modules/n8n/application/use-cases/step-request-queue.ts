import { Inject, Injectable } from '@nestjs/common';
import type { N8nStepKind } from '@aiteam/contracts';
import type { N8nStep } from '../../domain/entities/n8n-step';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';

/** Which work may start now: in order, one per step at a time, up to the limit of a day. */
@Injectable()
export class StepRequestQueue {
  constructor(
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
  ) {}

  /** At most one per step, the oldest first. */
  listStartable(kind: N8nStepKind, now: Date): Array<{ step: N8nStep; request: N8nStepRequest }> {
    return this.stepRepository
      .listSteps()
      .filter((step) => step.runner.kind === kind)
      .flatMap((step) => {
        const request = this.findStartable(step, now);
        return request === undefined ? [] : [{ step, request }];
      })
      .sort((first, second) =>
        first.request.toState().createdAt.localeCompare(second.request.toState().createdAt),
      );
  }

  private findStartable(step: N8nStep, now: Date): N8nStepRequest | undefined {
    const request = this.requestRepository.findOldestReceived(step.id);
    if (request === undefined || this.requestRepository.hasRequestInWork(step.id)) return undefined;
    const { runAfter, startedAt } = request.toState();
    if (runAfter !== null && Date.parse(runAfter) > now.getTime()) return undefined;
    // Work that already counted today (sent back, or tried again) is never stopped by the limit.
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (
      startedAt === null &&
      this.requestRepository.countStartedSince(step.id, midnight.toISOString()) >= step.dailyLimit
    ) {
      request.postpone(
        new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
        `Đã đủ ${step.dailyLimit} việc hôm nay. Việc này chờ sang ngày mai, hoặc tăng giới hạn của bước.`,
        { countsAttempt: false },
      );
      this.requestRepository.updateRequest(request);
      return undefined;
    }
    return request;
  }
}
