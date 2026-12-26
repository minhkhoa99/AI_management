import type { N8nConnection as N8nConnectionDto } from '@aiteam/contracts';
import { NotFoundError } from '../../../../shared/errors/app-error';
import type { N8nConnection } from '../../domain/entities/n8n-connection';
import type { N8nConnectionRepository } from '../../domain/repositories/n8n-connection.repository';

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
