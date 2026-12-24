export const OUTBOX_FOLDER = '.aiteam-outbox';
/** Relative to the agent's folder. */
export const OUTBOX_ITEMS_FILE = `${OUTBOX_FOLDER}/items.json`;

export type OutboxResult =
  | { accepted: true; detail: string }
  /** `givesUp`: the agent had its chances to correct it. */
  | { accepted: false; problem: string; givesUp: boolean };

/** What a scheduled task sends when it succeeds (automation module). */
export interface TaskOutbox {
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
