import type { N8nConnection as N8nConnectionDto } from '@aiteam/contracts';
import { NotFoundError } from '../../../../shared/errors/app-error';
import type { SecretVault } from '../../../providers/application/ports/secret-vault.port';
import type { N8nConnection } from '../../domain/entities/n8n-connection';
import type { N8nConnectionRepository } from '../../domain/repositories/n8n-connection.repository';
import type { N8nCredentials } from '../ports/n8n-gateway.port';

export function requireN8nConnection(
  connectionRepository: N8nConnectionRepository,
  connectionId: string,
): N8nConnection {
  const connection = connectionRepository.findN8nConnection(connectionId);
  if (connection === undefined) {
    throw new NotFoundError('Không tìm thấy kết nối n8n.', { code: 'N8N_CONNECTION_NOT_FOUND' });
  }
  return connection;
}

/** The key never leaves the server: only its last 4 characters do. */
export function toN8nConnectionDto(connection: N8nConnection): N8nConnectionDto {
  const { id, name, baseUrl, keyHint } = connection.toState();
  return { id, name, baseUrl, keyHint };
}

/** Decrypts the key only at the moment a request is sent. */
export function revealN8nCredentials(
  connection: N8nConnection,
  secretVault: SecretVault,
): N8nCredentials {
  const { baseUrl, encryptedKey } = connection.toState();
  return { baseUrl, apiKey: secretVault.decryptSecret(encryptedKey) };
}

export function buildFlowEditorUrl(baseUrl: string, flowId: string): string {
  return `${baseUrl}/workflow/${encodeURIComponent(flowId)}`;
}
