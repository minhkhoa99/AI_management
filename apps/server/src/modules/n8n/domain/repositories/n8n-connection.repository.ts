import type { N8nConnection } from '../entities/n8n-connection';

export const N8N_CONNECTION_REPOSITORY = Symbol('N8N_CONNECTION_REPOSITORY');

export interface N8nConnectionRepository {
  listN8nConnections(): N8nConnection[];
  findN8nConnection(connectionId: string): N8nConnection | undefined;
  insertN8nConnection(connection: N8nConnection): void;
  updateN8nConnection(connection: N8nConnection): void;
  deleteN8nConnection(connectionId: string): void;
  /** Flows the user lets hand over work. */
  listAllowedFlowIds(connectionId: string): string[];
  allowFlow(connectionId: string, flowId: string): void;
  forbidFlow(connectionId: string, flowId: string): void;
  /** Another server may use the same flow ids. */
  forbidAllFlows(connectionId: string): void;
}
