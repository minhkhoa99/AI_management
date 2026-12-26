import {
  n8nConnectionSchema,
  type N8nStepRequest,
  n8nStepRequestListSchema,
  n8nStepSchema,
} from '@aiteam/contracts';
import { expect, vi } from 'vitest';
import { AnswerStepRequestsUseCase } from '../modules/n8n/application/use-cases/answer-step-requests.use-case';
import { ReceiveHandoversUseCase } from '../modules/n8n/application/use-cases/receive-handovers.use-case';
import { ReturnStepResultsUseCase } from '../modules/n8n/application/use-cases/return-step-results.use-case';
import { SettleDepartmentRequestsUseCase } from '../modules/n8n/application/use-cases/settle-department-requests.use-case';
import { StartDepartmentRequestsUseCase } from '../modules/n8n/application/use-cases/start-department-requests.use-case';
import type { LocalEngineAdaptersOverride } from '../shared/runtime/local-engine-adapters-override';
import { type FakeN8n, type FakeWait, startFakeN8n } from './fake-n8n';
import { ScriptedEngine, waitFor } from './scripted-engine';
import { startTestApplication, type TestApplication } from './test-application';

/** aiteam connected to a fake n8n whose flow "flow" may hand over work. Time only passes on demand. */
export class N8nHarness {
  private runCount = 0;

  private constructor(
    public app: TestApplication,
    readonly engine: ScriptedEngine,
    readonly n8n: FakeN8n,
    readonly connectionId: string,
  ) {}

  static async start(
    options: { database?: string; localEngines?: LocalEngineAdaptersOverride } = {},
  ): Promise<N8nHarness> {
    // Noon: passing a few minutes never changes the day.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) });
    const n8n = await startFakeN8n();
    const engine = new ScriptedEngine();
    engine.respond = () => Promise.resolve('Hỏi giá');
    const app = await startTestApplication(options.database ?? ':memory:', {
      agentEngineOverride: engine,
      ...(options.localEngines === undefined
        ? {}
        : { localEngineAdaptersOverride: options.localEngines }),
    });
    const saved = await app.callApi('POST', '/api/n8n/connections', {
      name: 'n8n',
      baseUrl: n8n.baseUrl,
      apiKey: n8n.apiKey,
    });
    const connectionId = n8nConnectionSchema.parse(saved.body).id;
    app.database
      .prepare("INSERT INTO n8n_flow_permissions (connection_id, flow_id) VALUES (?, 'flow')")
      .run(connectionId);
    return new N8nHarness(app, engine, n8n, connectionId);
  }

  async close(): Promise<void> {
    vi.useRealTimers();
    await this.app.closeApplication();
    await this.n8n.close();
  }

  stepBody(changes: object = {}): object {
    return {
      name: 'Phân loại',
      instructions: 'Phân loại email.',
      result: { kind: 'text' },
      reviewPolicy: 'final_review',
      runner: { kind: 'answer', provider: 'claude_code', model: 'haiku' },
      ...changes,
    };
  }

  async createStep(changes: object = {}) {
    const saved = await this.app.callApi('POST', '/api/n8n/steps', this.stepBody(changes));
    expect(saved.statusCode, JSON.stringify(saved.body)).toBe(201);
    return n8nStepSchema.parse(saved.body);
  }

  passTime(seconds: number): void {
    vi.setSystemTime(Date.now() + seconds * 1000);
  }

  /** A run that hands one input after the other to a step; returns its id. */
  handOver(stepId: string, ...inputs: unknown[]): string {
    const runId = this.nextRunId();
    const waits = (inputs.length === 0 ? ['Email'] : inputs).map((input, round) => ({
      round,
      items: [this.n8n.handOver(runId, stepId, input)],
    }));
    return this.startRun(runId, waits);
  }

  nextRunId(): string {
    return `r${(this.runCount += 1)}`;
  }

  startRun(runId: string, waits: FakeWait[]): string {
    this.n8n.startRun(runId, 'flow', waits);
    // aiteam asks n8n every 10 seconds.
    this.passTime(10);
    return runId;
  }

  /** What the scheduler does every second, without waiting for it. */
  workOnce(): void {
    void this.app.application.get(ReceiveHandoversUseCase).receiveHandovers();
    this.app.application.get(AnswerStepRequestsUseCase).startAnswering();
    this.app.application.get(SettleDepartmentRequestsUseCase).settleDepartmentRequests();
    void this.app.application.get(StartDepartmentRequestsUseCase).startDepartmentRequests();
    void this.app.application.get(ReturnStepResultsUseCase).returnResults();
  }

  async listRequests(): Promise<N8nStepRequest[]> {
    const listed = await this.app.callApi(
      'GET',
      `/api/n8n/step-requests?connectionId=${this.connectionId}&flowId=flow`,
    );
    return n8nStepRequestListSchema.parse(listed.body);
  }

  /** Works until the newest request of the run is in one of `statuses`. */
  async waitForStatus(runId: string, ...statuses: string[]): Promise<N8nStepRequest> {
    return this.waitForRequest(
      runId,
      ({ status }) => statuses.includes(status),
      statuses.join('/'),
    );
  }

  async waitForRequest(
    runId: string,
    accept: (request: N8nStepRequest) => boolean,
    label: string,
  ): Promise<N8nStepRequest> {
    const found = await waitFor(
      async () => {
        this.workOnce();
        return (await this.listRequests()).find(({ executionId }) => executionId === runId);
      },
      (request) => request !== undefined && accept(request),
      `${runId}: ${label}`,
    );
    return found!;
  }

  decide(requestId: string, decision: string, note = '') {
    return this.app.callApi('POST', `/api/n8n/step-requests/${requestId}/decision`, {
      decision,
      note,
    });
  }
}
