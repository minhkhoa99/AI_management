import type { N8nStepResult } from '@aiteam/contracts';
import styles from './n8n.module.css';

/** What goes back to n8n, as plain text: it may repeat words of strangers. */
export function StepResult({ result, isOpen }: { result: N8nStepResult; isOpen: boolean }) {
  const fields = result.data === null ? null : JSON.stringify(result.data, null, 2);
  return (
    <details className={styles.stepResult} open={isOpen}>
      <summary>Kết quả trả về n8n</summary>
      <pre>{result.text}</pre>
      {fields !== null && fields !== result.text && <pre>{fields}</pre>}
    </details>
  );
}
