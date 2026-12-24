import { Inject, Injectable } from '@nestjs/common';
import {
  type DeliveryAction as DeliveryActionDto,
  type SaveDeliveryActionRequest,
  YOUTUBE_REFRESH_TOKEN,
} from '@aiteam/contracts';
import { ConflictError } from '../../../../shared/errors/app-error';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import { buildKeyHint } from '../../../providers/domain/entities/provider-connection';
import { DeliveryAction } from '../../domain/entities/delivery-action';
import {
  DELIVERY_ACTION_REPOSITORY,
  DELIVERY_REPOSITORY,
  type DeliveryActionRepository,
  type DeliveryRepository,
} from '../../domain/repositories/delivery.repository';
import { requireUsableAction } from './delivery-lookup';

@Injectable()
export class DeliveryActionPresenter {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
  ) {}

  presentAction(action: DeliveryAction): DeliveryActionDto {
    const state = action.toState();
    return {
      id: state.id,
      name: state.name,
      config: state.config,
      fields: state.fields,
      dedupeFields: state.dedupeFields,
      dedupeLocked: this.deliveryRepository.hasHistory(state.id),
      secrets: state.secrets
        .filter(({ name }) => name !== YOUTUBE_REFRESH_TOKEN)
        .map(({ name, hint }) => ({ name, hint })),
      accountLabel: state.accountLabel,
      usedBy: this.actionRepository.listScheduleTitles(state.id),
    };
  }
}

@Injectable()
export class ListDeliveryActionsUseCase {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    private readonly presenter: DeliveryActionPresenter,
  ) {}

  listDeliveryActions(): DeliveryActionDto[] {
    return this.actionRepository
      .listActions()
      .map((action) => this.presenter.presentAction(action));
  }
}

@Injectable()
export class SaveDeliveryActionUseCase {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    private readonly presenter: DeliveryActionPresenter,
  ) {}

  createDeliveryAction(request: SaveDeliveryActionRequest): DeliveryActionDto {
    const action = DeliveryAction.createNew(
      this.idGenerator.generateId(),
      request,
      this.encryptSecret,
    );
    this.actionRepository.insertAction(action);
    return this.presenter.presentAction(action);
  }

  updateDeliveryAction(actionId: string, request: SaveDeliveryActionRequest): DeliveryActionDto {
    const action = requireUsableAction(this.actionRepository, actionId);
    action.changeConfiguration(
      request,
      this.encryptSecret,
      this.deliveryRepository.hasHistory(actionId),
    );
    this.actionRepository.updateAction(action);
    return this.presenter.presentAction(action);
  }

  private readonly encryptSecret = (value: string) => ({
    encryptedValue: this.secretVault.encryptSecret(value),
    hint: buildKeyHint(value),
  });
}

/** Archives: what was sent through the action stays readable and keeps guarding against repeats. */
@Injectable()
export class DeleteDeliveryActionUseCase {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(DELIVERY_REPOSITORY) private readonly deliveryRepository: DeliveryRepository,
  ) {}

  deleteDeliveryAction(actionId: string): void {
    const action = requireUsableAction(this.actionRepository, actionId);
    const usedBy = this.actionRepository.listScheduleTitles(actionId);
    if (usedBy.length > 0) {
      throw new ConflictError(`Lịch đang dùng hành động này: ${usedBy.join(', ')}.`, {
        code: 'DELIVERY_ACTION_IN_USE',
      });
    }
    if (
      this.deliveryRepository.hasUnsentWork(actionId) ||
      this.deliveryRepository.hasOpenRun({ actionId })
    ) {
      throw new ConflictError('Còn mục chưa gửi xong qua hành động này.', {
        code: 'DELIVERY_ACTION_BUSY',
      });
    }
    action.archive();
    this.actionRepository.updateAction(action);
  }
}
