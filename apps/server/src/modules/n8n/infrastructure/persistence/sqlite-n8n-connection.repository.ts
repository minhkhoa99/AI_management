import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import { N8nConnection } from '../../domain/entities/n8n-connection';
import type { N8nConnectionRepository } from '../../domain/repositories/n8n-connection.repository';

interface N8nConnectionRow {
  id: string;
  name: string;
  base_url: string;
  encrypted_key: string;
  key_hint: string | null;
}

const CONNECTION_COLUMNS = 'id, name, base_url, encrypted_key, key_hint';

@Injectable()
export class SqliteN8nConnectionRepository implements N8nConnectionRepository {
  private readonly selectAllStatement: StatementSync;
  private readonly selectByIdStatement: StatementSync;
  private readonly insertStatement: StatementSync;
  private readonly updateStatement: StatementSync;
  private readonly deleteStatement: StatementSync;
  private readonly selectAllowedFlowsStatement: StatementSync;
  private readonly allowFlowStatement: StatementSync;
  private readonly forbidFlowStatement: StatementSync;
  private readonly forbidAllFlowsStatement: StatementSync;

  constructor(@Inject(SQLITE_DATABASE) database: DatabaseSync) {
    this.selectAllStatement = database.prepare(
      `SELECT ${CONNECTION_COLUMNS} FROM n8n_connections ORDER BY rowid`,
    );
    this.selectByIdStatement = database.prepare(
      `SELECT ${CONNECTION_COLUMNS} FROM n8n_connections WHERE id = ?`,
    );
    this.insertStatement = database.prepare(
      `INSERT INTO n8n_connections (${CONNECTION_COLUMNS}) VALUES (?, ?, ?, ?, ?)`,
    );
    this.updateStatement = database.prepare(
      'UPDATE n8n_connections SET name = ?, base_url = ?, encrypted_key = ?, key_hint = ? WHERE id = ?',
    );
    this.deleteStatement = database.prepare('DELETE FROM n8n_connections WHERE id = ?');
    this.selectAllowedFlowsStatement = database.prepare(
      'SELECT flow_id FROM n8n_flow_permissions WHERE connection_id = ? ORDER BY rowid',
    );
    this.allowFlowStatement = database.prepare(
      'INSERT INTO n8n_flow_permissions (connection_id, flow_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
    );
    this.forbidFlowStatement = database.prepare(
      'DELETE FROM n8n_flow_permissions WHERE connection_id = ? AND flow_id = ?',
    );
    this.forbidAllFlowsStatement = database.prepare(
      'DELETE FROM n8n_flow_permissions WHERE connection_id = ?',
    );
  }

  listN8nConnections(): N8nConnection[] {
    return (this.selectAllStatement.all() as unknown as N8nConnectionRow[]).map(restoreConnection);
  }

  findN8nConnection(connectionId: string): N8nConnection | undefined {
    const row = this.selectByIdStatement.get(connectionId) as N8nConnectionRow | undefined;
    return row === undefined ? undefined : restoreConnection(row);
  }

  insertN8nConnection(connection: N8nConnection): void {
    const { id, name, baseUrl, encryptedKey, keyHint } = connection.toState();
    this.insertStatement.run(id, name, baseUrl, encryptedKey, keyHint);
  }

  updateN8nConnection(connection: N8nConnection): void {
    const { id, name, baseUrl, encryptedKey, keyHint } = connection.toState();
    this.updateStatement.run(name, baseUrl, encryptedKey, keyHint, id);
  }

  deleteN8nConnection(connectionId: string): void {
    this.deleteStatement.run(connectionId);
  }

  listAllowedFlowIds(connectionId: string): string[] {
    return (this.selectAllowedFlowsStatement.all(connectionId) as { flow_id: string }[]).map(
      (row) => row.flow_id,
    );
  }

  allowFlow(connectionId: string, flowId: string): void {
    this.allowFlowStatement.run(connectionId, flowId);
  }

  forbidFlow(connectionId: string, flowId: string): void {
    this.forbidFlowStatement.run(connectionId, flowId);
  }

  forbidAllFlows(connectionId: string): void {
    this.forbidAllFlowsStatement.run(connectionId);
  }
}

function restoreConnection(row: N8nConnectionRow): N8nConnection {
  return N8nConnection.restore({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    encryptedKey: row.encrypted_key,
    keyHint: row.key_hint,
  });
}
