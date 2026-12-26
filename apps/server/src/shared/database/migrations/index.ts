import type { SqlMigration } from '../sql-migration';
import { initialSchemaMigration } from './001-initial-schema';
import constrainEnumerationsSql from './002_constrain_enumerations.sql';
import organizationRulesSql from './003_organization_rules.sql';
import engineSettingsSql from './004_engine_settings.sql';
import cliProcessRecordsSql from './005_cli_process_records.sql';
import workflowStepOwnersSql from './006_workflow_step_owners.sql';
import tasksAndWorkspaceSql from './007_tasks_and_workspace.sql';
import taskExecutionSql from './008_task_execution.sql';
import taskReviewSql from './009_task_review.sql';
import taskPreviewSql from './010_task_preview.sql';
import taskSubtasksSql from './011_task_subtasks.sql';
import departmentSkillsSql from './012_department_skills.sql';
import antigravityEngineSql from './013_antigravity_engine.sql';
import taskReviewPendingSql from './014_task_review_pending.sql';
import departmentHandoffSql from './015_department_handoff.sql';
import knowledgeSql from './016_knowledge.sql';
import schedulesSql from './017_schedules.sql';
import deliveriesSql from './018_deliveries.sql';
import youtubeActionSql from './019_youtube_action.sql';
import customRolesSql from './020_custom_roles.sql';
import n8nConnectionsSql from './021_n8n_connections.sql';
import n8nStepsSql from './022_n8n_steps.sql';

/** Every schema migration, in ascending version order. Append only; never edit a released one. */
export const ALL_MIGRATIONS: readonly SqlMigration[] = [
  initialSchemaMigration,
  {
    version: 2,
    name: 'constrain-enumerations',
    sql: constrainEnumerationsSql,
    rebuildsTables: true,
  },
  {
    version: 3,
    name: 'organization-rules',
    sql: organizationRulesSql,
    rebuildsTables: true,
  },
  { version: 4, name: 'engine-settings', sql: engineSettingsSql },
  { version: 5, name: 'cli-process-records', sql: cliProcessRecordsSql },
  {
    version: 6,
    name: 'workflow-step-owners',
    sql: workflowStepOwnersSql,
    rebuildsTables: true,
  },
  { version: 7, name: 'tasks-and-workspace', sql: tasksAndWorkspaceSql },
  { version: 8, name: 'task-execution', sql: taskExecutionSql },
  { version: 9, name: 'task-review', sql: taskReviewSql, rebuildsTables: true },
  { version: 10, name: 'task-preview', sql: taskPreviewSql },
  { version: 11, name: 'task-subtasks', sql: taskSubtasksSql },
  { version: 12, name: 'department-skills', sql: departmentSkillsSql },
  {
    version: 13,
    name: 'antigravity-engine',
    sql: antigravityEngineSql,
    rebuildsTables: true,
  },
  { version: 14, name: 'task-review-pending', sql: taskReviewPendingSql },
  {
    version: 15,
    name: 'department-handoff',
    sql: departmentHandoffSql,
    rebuildsTables: true,
  },
  { version: 16, name: 'knowledge', sql: knowledgeSql },
  { version: 17, name: 'schedules', sql: schedulesSql, rebuildsTables: true },
  { version: 18, name: 'deliveries', sql: deliveriesSql },
  { version: 19, name: 'youtube-action', sql: youtubeActionSql, rebuildsTables: true },
  { version: 20, name: 'custom-roles', sql: customRolesSql, rebuildsTables: true },
  { version: 21, name: 'n8n-connections', sql: n8nConnectionsSql },
  { version: 22, name: 'n8n-steps', sql: n8nStepsSql },
];
