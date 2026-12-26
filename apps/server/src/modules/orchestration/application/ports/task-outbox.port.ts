export const OUTBOX_FOLDER = '.aiteam-outbox';
/** Relative to the agent's folder. */
export const OUTBOX_ITEMS_FILE = `${OUTBOX_FOLDER}/items.json`;
/** Times the agent may correct what it wrote before the task fails. */
export const OUTBOX_CORRECTIONS = 2;

export type OutboxResult =
  | { accepted: true; detail: string }
  /** `givesUp`: the agent had its chances to correct it. */
  | { accepted: false; problem: string; givesUp: boolean };

/** What a task hands over when it succeeds: a schedule sends it, a flow on n8n goes on with it. */
export interface TaskOutbox {
  /** Whether this module created the task; at most one does. */
  ownsTask(taskId: string): boolean;
  /** Text from outside that everybody working on the task needs, already quoted as reference. */
  describeInput(taskId: string): string | null;
  /** What the agent that makes the result is told to write; null when the task sends nothing. */
  describeOutbox(taskId: string): string | null;
  /** true once per task, before the first turn that writes: whatever is there is not from it. */
  openOutbox(taskId: string): boolean;
  /** Takes a copy of what the agent wrote. Never rejects. */
  collectOutbox(input: {
    taskId: string;
    worktreePath: string;
    workDirectory: string;
  }): Promise<OutboxResult>;
}
