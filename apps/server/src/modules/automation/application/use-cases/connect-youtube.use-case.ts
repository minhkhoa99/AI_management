import { Inject, Injectable } from '@nestjs/common';
import { YOUTUBE_CLIENT_SECRET } from '@aiteam/contracts';
import { ConflictError } from '../../../../shared/errors/app-error';
import { LiveUpdateHub } from '../../../../shared/events/live-update-hub';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import {
  DELIVERY_ACTION_REPOSITORY,
  type DeliveryActionRepository,
} from '../../domain/repositories/delivery.repository';
import { GOOGLE_ACCOUNT, type GoogleAccount } from '../ports/google-account.port';
import { requireUsableAction } from './delivery-lookup';

/** "Kết nối": the user signs in at Google once; the token is stored encrypted with the action. */
@Injectable()
export class ConnectYoutubeUseCase {
  constructor(
    @Inject(DELIVERY_ACTION_REPOSITORY)
    private readonly actionRepository: DeliveryActionRepository,
    @Inject(GOOGLE_ACCOUNT) private readonly googleAccount: GoogleAccount,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    private readonly liveUpdateHub: LiveUpdateHub,
  ) {}

  startConnection(actionId: string): Promise<string> {
    const { config, secrets } = requireUsableAction(this.actionRepository, actionId).toState();
    const clientSecret = secrets.find((secret) => secret.name === YOUTUBE_CLIENT_SECRET);
    if (config.kind !== 'youtube' || clientSecret === undefined) {
      throw new ConflictError('Hành động này không kết nối YouTube.', {
        code: 'DELIVERY_ACTION_NOT_YOUTUBE',
      });
    }
    const { clientId } = config;
    return this.googleAccount.startSignIn(
      { clientId, clientSecret: this.secretVault.decryptSecret(clientSecret.encryptedValue) },
      ({ refreshToken, channelTitle }) => {
        // Read again: the action may have been changed or deleted while the user signed in.
        const action = requireUsableAction(this.actionRepository, actionId);
        action.connectAccount(clientId, this.secretVault.encryptSecret(refreshToken), channelTitle);
        this.actionRepository.updateAction(action);
        this.liveUpdateHub.publishLiveUpdate({
          type: 'schedule.changed',
          taskId: null,
          departmentId: null,
          agentId: null,
          event: null,
        });
      },
    );
  }
}
