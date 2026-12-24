import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { Inject, Injectable } from '@nestjs/common';
import { deliveryActionConfigSchema, type DeliveryField } from '@aiteam/contracts';
import { SQLITE_DATABASE } from '../../../../shared/database/sqlite-connection';
import { DeliveryAction, type StoredSecret } from '../../domain/entities/delivery-action';
import type { DeliveryActionRepository } from '../../domain/repositories/delivery.repository';

interface ActionRow {
  id: string;
  name: string;
  config_json: string;
  fields_json: string;
  dedupe_fields_json: string;
  secrets_json: string;
  account_label: string | null;
  archived_at: string | null;
}

const ACTION_COLUMNS =
  'id, name, config_json, fields_json, dedupe_fields_json, secrets_json, account_label, archived_at';

@Injectable()
export class SqliteDeliveryActionRepository implements DeliveryActionRepository {
  private readonly insertStatement: StatementSync;
  private readonly updateStatement: StatementSync;
  private readonly selectByIdStatement: StatementSync;
  private readonly selectAllStatement: StatementSync;
  private readonly selectTitlesStatement: StatementSync;

  constructor(@Inject(SQLITE_DATABASE) database: DatabaseSync) {
    this.insertStatement = database.prepare(
      `INSERT INTO delivery_actions
         (name, config_json, fields_json, dedupe_fields_json, secrets_json, account_label, kind, id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.updateStatement = database.prepare(
      `UPDATE delivery_actions SET name = ?, config_json = ?, fields_json = ?,
         dedupe_fields_json = ?, secrets_json = ?, account_label = ?,
         archived_at = CASE WHEN ? = 1
           THEN COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) END
       WHERE id = ?`,
    );
    this.selectByIdStatement = database.prepare(
      `SELECT ${ACTION_COLUMNS} FROM delivery_actions WHERE id = ?`,
    );
    this.selectAllStatement = database.prepare(
      `SELECT ${ACTION_COLUMNS} FROM delivery_actions WHERE archived_at IS NULL
        ORDER BY created_at, rowid`,
    );
    this.selectTitlesStatement = database.prepare(
      `SELECT json_extract(template_json, '$.title') AS title FROM schedules
        WHERE delivery_action_id = ? ORDER BY created_at, rowid`,
    );
  }

  insertAction(action: DeliveryAction): void {
    const { config, id } = action.toState();
    this.insertStatement.run(...contentColumns(action), config.kind, id);
  }

  updateAction(action: DeliveryAction): void {
    const { archived, id } = action.toState();
    this.updateStatement.run(...contentColumns(action), archived ? 1 : 0, id);
  }

  findAction(actionId: string): DeliveryAction | undefined {
    const row = this.selectByIdStatement.get(actionId) as ActionRow | undefined;
    return row === undefined ? undefined : restoreAction(row);
  }

  listActions(): DeliveryAction[] {
    return (this.selectAllStatement.all() as unknown as ActionRow[]).map(restoreAction);
  }

  listScheduleTitles(actionId: string): string[] {
    return (this.selectTitlesStatement.all(actionId) as Array<{ title: string }>).map(
      (row) => row.title,
    );
  }
}

function contentColumns(action: DeliveryAction) {
  const state = action.toState();
  return [
    state.name,
    JSON.stringify(state.config),
    JSON.stringify(state.fields),
    JSON.stringify(state.dedupeFields),
    JSON.stringify(state.secrets),
    state.accountLabel,
  ] as const;
}

function restoreAction(row: ActionRow): DeliveryAction {
  return DeliveryAction.restore({
    id: row.id,
    name: row.name,
    config: deliveryActionConfigSchema.parse(JSON.parse(row.config_json)),
    fields: JSON.parse(row.fields_json) as DeliveryField[],
    dedupeFields: JSON.parse(row.dedupe_fields_json) as string[],
    secrets: JSON.parse(row.secrets_json) as StoredSecret[],
    accountLabel: row.account_label,
    archived: row.archived_at !== null,
  });
}
