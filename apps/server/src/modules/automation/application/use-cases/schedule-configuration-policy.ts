import { Inject, Injectable } from '@nestjs/common';
import type { SaveScheduleRequest } from '@aiteam/contracts';
import { TaskTemplatePolicy } from '../../../orchestration/application/use-cases/task-template-policy';
import type { ScheduleConfiguration } from '../../domain/entities/schedule';
import {
  DELIVERY_ACTION_REPOSITORY,
  type DeliveryActionRepository,
} from '../../domain/repositories/delivery.repository';
import { requireUsableAction } from './delivery-lookup';

/** Finds mistakes while the user is still at the form instead of at the first run. */
@Injectable()
export class ScheduleConfigurationPolicy {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    private readonly templatePolicy: TaskTemplatePolicy,
  ) {}

  async requireUsableConfiguration(request: SaveScheduleRequest): Promise<ScheduleConfiguration> {
    const { task, outputStepId, delivery } = request;
    if (delivery !== null) requireUsableAction(this.actionRepository, delivery.actionId);
    await this.templatePolicy.requireUsableTemplate(task, {
      outputStepId,
      writesResult: delivery !== null,
    });
    return {
      timing: request.timing,
      reviewPolicy: request.reviewPolicy,
      outputStepId,
      delivery,
      template: task,
    };
  }
}
