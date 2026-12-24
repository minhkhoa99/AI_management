import { NotFoundError } from '../../../../shared/errors/app-error';
import type { DeliveryAction } from '../../domain/entities/delivery-action';
import type {
  DeliveryActionRepository,
  DeliveryRecord,
  DeliveryRepository,
} from '../../domain/repositories/delivery.repository';

/** An action that may still be used (archived ones only name old deliveries). */
export function requireUsableAction(
  repository: DeliveryActionRepository,
  actionId: string,
): DeliveryAction {
  const action = repository.findAction(actionId);
  if (action === undefined || action.toState().archived) {
    throw new NotFoundError('Không tìm thấy hành động gửi.', { code: 'DELIVERY_ACTION_NOT_FOUND' });
  }
  return action;
}

export function requireDelivery(
  repository: DeliveryRepository,
  deliveryId: string,
): DeliveryRecord {
  const delivery = repository.findDelivery(deliveryId);
  if (delivery === undefined) {
    throw new NotFoundError('Không tìm thấy mục gửi.', { code: 'DELIVERY_NOT_FOUND' });
  }
  return delivery;
}
