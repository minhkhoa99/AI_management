import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AppError } from '../../../../shared/errors/app-error';
import { ID_GENERATOR, type IdGenerator } from '../../../../shared/identifiers/id-generator';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import type { N8nConnection } from '../../domain/entities/n8n-connection';
import { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import { type Handover, readHandover, type WaitingRun } from '../../domain/handover';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import {
  N8N_GATEWAY,
  type N8nCredentials,
  type N8nGateway,
  type StoppedRun,
} from '../ports/n8n-gateway.port';
import { revealN8nCredentials } from './n8n-connection-lookup';

const POLL_INTERVAL_MS = 10_000;
const POLL_INTERVAL_MAX_MS = 5 * 60_000;
/** Runs read per flow each time; the others wait for the next time. */
const RUNS_READ_AT_ONCE = 10;

/** When a wait is worth reading again; Infinity once it was read. */
interface KnownWait {
  dueAt: number;
  intervalMs: number;
}

interface PollState {
  isAsking: boolean;
  dueAt: number;
  intervalMs: number;
}

/**
 * Asks each n8n server for runs that wait for aiteam and writes their work down, once per wait.
 * Only flows the user allowed are read. Never logs what a flow hands over.
 */
@Injectable()
export class ReceiveHandoversUseCase implements OnApplicationShutdown {
  private readonly pollStates = new Map<string, PollState>();
  /** Waits already looked at, per flow: a wait of the user's own is read once. */
  private readonly knownWaits = new Map<string, Map<string, KnownWait>>();
  private isStopped = false;

  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  onApplicationShutdown(): void {
    this.isStopped = true;
  }

  /** Never rejects. Ends when every server that was due has answered: do not wait for it. */
  async receiveHandovers(): Promise<void> {
    if (this.isStopped) return;
    await Promise.all(
      this.connectionRepository
        .listN8nConnections()
        .map((connection) => this.askServer(connection)),
    );
  }

  private async askServer(connection: N8nConnection): Promise<void> {
    const { id: connectionId } = connection.toState();
    const flowIds = this.connectionRepository.listAllowedFlowIds(connectionId);
    const poll = this.pollStates.get(connectionId) ?? {
      isAsking: false,
      dueAt: 0,
      intervalMs: POLL_INTERVAL_MS,
    };
    if (flowIds.length === 0 || poll.isAsking || Date.now() < poll.dueAt) return;
    this.pollStates.set(connectionId, poll);
    poll.isAsking = true;
    try {
      const credentials = revealN8nCredentials(connection, this.secretVault);
      for (const flowId of flowIds) await this.receiveFromFlow(connectionId, credentials, flowId);
      poll.intervalMs = POLL_INTERVAL_MS;
    } catch (error) {
      poll.intervalMs = Math.min(poll.intervalMs * 2, POLL_INTERVAL_MAX_MS);
      if (!this.isStopped) {
        this.logger.warn(
          error instanceof AppError
            ? { connectionId, code: error.code }
            : { connectionId, err: error },
          'n8n could not be asked for work',
        );
      }
    } finally {
      poll.isAsking = false;
      poll.dueAt = Date.now() + poll.intervalMs;
    }
  }

  private async receiveFromFlow(
    connectionId: string,
    credentials: N8nCredentials,
    flowId: string,
  ): Promise<void> {
    const waitKey = ({ runId, stoppedAt }: StoppedRun) => `${runId} ${stoppedAt ?? ''}`;
    const listed = await this.gateway.listWaitingRuns(credentials, flowId);
    if (this.isStopped) return;
    const listedKeys = new Set(listed.map(waitKey));
    const flowKey = `${connectionId} ${flowId}`;
    const known = new Map(
      [...(this.knownWaits.get(flowKey) ?? [])].filter(([key]) => listedKeys.has(key)),
    );
    this.knownWaits.set(flowKey, known);
    const unknownRuns = listed
      .filter(
        (stoppedRun) =>
          Date.now() >= (known.get(waitKey(stoppedRun))?.dueAt ?? 0) &&
          !this.requestRepository.hasOpenRequestOfRun(connectionId, stoppedRun.runId),
      )
      .reverse()
      .slice(0, RUNS_READ_AT_ONCE);
    for (const stoppedRun of unknownRuns) {
      const key = waitKey(stoppedRun);
      const waitingRun = await this.readRun(connectionId, credentials, flowId, stoppedRun);
      if (this.isStopped) return;
      // Turned off, or the connection deleted, while n8n was answering.
      if (!this.connectionRepository.listAllowedFlowIds(connectionId).includes(flowId)) return;
      if (waitingRun === null) continue;
      if (waitingRun === 'failed') {
        const intervalMs = Math.min(
          (known.get(key)?.intervalMs ?? POLL_INTERVAL_MS / 2) * 2,
          POLL_INTERVAL_MAX_MS,
        );
        known.set(key, { dueAt: Date.now() + intervalMs, intervalMs });
        continue;
      }
      if (waitingRun !== 'written') this.writeRequest(connectionId, credentials, waitingRun);
      known.set(key, { dueAt: Infinity, intervalMs: 0 });
    }
  }

  /**
   * A run with an answer nobody can read is shown to the user. One that n8n fails on is tried again
   * later. Neither blocks the other runs and flows.
   */
  private async readRun(
    connectionId: string,
    credentials: N8nCredentials,
    flowId: string,
    { runId, stoppedAt }: StoppedRun,
  ): Promise<WaitingRun | 'written' | 'failed' | null> {
    try {
      return await this.gateway.readWaitingRun(credentials, runId);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (this.isStopped) return null;
      if (error.code !== 'N8N_ANSWER_INVALID') {
        this.logger.warn({ connectionId, flowId, runId, code: error.code }, 'n8n run not readable');
        return 'failed';
      }
      this.insertRequest(
        connectionId,
        // Where it waits is unknown; when it stopped tells its waits apart.
        { runId, flowId, waitNode: stoppedAt ?? '', waitRound: 0 },
        {
          kind: 'invalid',
          code: 'RUN_UNREADABLE',
          message: `Không đọc được lần chạy ${runId}: ${error.message}`,
          resumeUrl: null,
        },
      );
      return 'written';
    }
  }

  private writeRequest(
    connectionId: string,
    { baseUrl }: N8nCredentials,
    waitingRun: WaitingRun,
  ): void {
    const handover = readHandover(waitingRun, baseUrl);
    if (handover.kind !== 'foreign') this.insertRequest(connectionId, waitingRun, handover);
  }

  private insertRequest(
    connectionId: string,
    waitingRun: Omit<WaitingRun, 'items'>,
    handover: Exclude<Handover, { kind: 'foreign' }>,
  ): void {
    const request = N8nStepRequest.receive({
      id: this.idGenerator.generateId(),
      connectionId,
      waitingRun,
      handover,
      step: handover.kind === 'valid' ? this.stepRepository.findStep(handover.stepId) : undefined,
      encryptedResumeUrl:
        handover.resumeUrl === null ? null : this.secretVault.encryptSecret(handover.resumeUrl),
      now: new Date(),
    });
    if (!this.requestRepository.insertRequest(request)) return;
    this.logger.info(
      { connectionId, requestId: request.id, status: request.toState().status },
      'n8n work received',
    );
  }
}
