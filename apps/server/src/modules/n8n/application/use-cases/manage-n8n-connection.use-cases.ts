import { Inject, Injectable } from '@nestjs/common';
import type {
  N8nConnection as N8nConnectionDto,
  SaveN8nConnectionRequest,
} from '@aiteam/contracts';
import { ConflictError, ValidationError } from '../../../../shared/errors/app-error';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import { buildKeyHint } from '../../../providers/domain/entities/provider-connection';
import { N8nConnection, type StoredN8nKey } from '../../domain/entities/n8n-connection';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { requireN8nConnection, toN8nConnectionDto } from './n8n-connection-lookup';

const encryptKey = (secretVault: SecretVault, apiKey: string): StoredN8nKey => ({
  encryptedKey: secretVault.encryptSecret(apiKey),
  keyHint: buildKeyHint(apiKey),
});

/** Runs on that server still wait for their result. */
function requireNoOpenWork(
  requestRepository: N8nStepRequestRepository,
  connectionId: string,
  change: string,
): void {
  if (!requestRepository.hasOpenRequestOfConnection(connectionId)) return;
  throw new ConflictError(
    `Còn việc của n8n này chưa trả kết quả. Chờ xong hoặc bỏ các việc đó trước khi ${change}.`,
    { code: 'N8N_CONNECTION_BUSY' },
  );
}

@Injectable()
export class ListN8nConnectionsUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
  ) {}

  listN8nConnections(): N8nConnectionDto[] {
    return this.connectionRepository.listN8nConnections().map(toN8nConnectionDto);
  }
}

@Injectable()
export class CreateN8nConnectionUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
  ) {}

  createN8nConnection(request: SaveN8nConnectionRequest): N8nConnectionDto {
    if (request.apiKey === undefined) {
      throw new ValidationError('Nhập API key của n8n.', { code: 'API_KEY_REQUIRED' });
    }
    const connection = N8nConnection.createNew(
      this.idGenerator.generateId(),
      request,
      encryptKey(this.secretVault, request.apiKey),
    );
    this.connectionRepository.insertN8nConnection(connection);
    return toN8nConnectionDto(connection);
  }
}

@Injectable()
export class UpdateN8nConnectionUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
  ) {}

  updateN8nConnection(connectionId: string, request: SaveN8nConnectionRequest): N8nConnectionDto {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    const addressChanged = connection.updateDetails(
      request,
      request.apiKey === undefined ? null : encryptKey(this.secretVault, request.apiKey),
    );
    if (addressChanged) {
      requireNoOpenWork(this.requestRepository, connectionId, 'đổi địa chỉ');
      this.connectionRepository.forbidAllFlows(connectionId);
    }
    this.connectionRepository.updateN8nConnection(connection);
    return toN8nConnectionDto(connection);
  }
}

@Injectable()
export class DeleteN8nConnectionUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
  ) {}

  /** Only forgets the server: its flows are not touched. */
  deleteN8nConnection(connectionId: string): void {
    requireN8nConnection(this.connectionRepository, connectionId);
    requireNoOpenWork(this.requestRepository, connectionId, 'xoá kết nối');
    this.connectionRepository.deleteN8nConnection(connectionId);
  }
}
