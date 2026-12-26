'use client';

import Link from 'next/link';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { StatusNotice } from '../../../shared/ui/controls';
import { loadN8nRequestsOfTask } from '../../n8n/n8n-bell-api';
import { StepResult } from '../../n8n/components/step-result';

/** What the user approves: the result for a flow on n8n, or what a schedule will send. */
export function ReviewedResult({ taskId }: { taskId: string }) {
  const requests = useApiQuery(`n8n-requests:task:${taskId}`, () => loadN8nRequestsOfTask(taskId));
  if (requests.status === 'loading') return null;
  if (requests.status === 'error') {
    return <StatusNotice outcome={{ tone: 'error', error: requests.error }} />;
  }
  const [request] = requests.result;
  if (request === undefined) {
    return (
      <Link href={`/automations/?task=${encodeURIComponent(taskId)}`}>
        Xem lần chạy và nội dung sẽ gửi
      </Link>
    );
  }
  return (
    <>
      {request.result !== null && <StepResult result={request.result} isOpen />}
      <Link href={`/automations/?n8n=${encodeURIComponent(request.connectionId)}`}>
        Trả về luồng n8n, bước {request.stepName}
      </Link>
    </>
  );
}
