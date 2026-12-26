import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AppError } from '../../../../shared/errors/app-error';
import { APP_LOGGER, type AppLogger } from '../../../../shared/logging/app-logger';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import type { N8nStepRequest } from '../../domain/entities/n8n-step-request';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_STEP_REQUEST_REPOSITORY,
  type N8nStepRequestRepository,
} from '../../domain/repositories/n8n-step-request.repository';
import { N8N_GATEWAY, type N8nGateway } from '../ports/n8n-gateway.port';
import { requireN8nConnection, revealN8nCredentials } from './n8n-connection-lookup';

const FIRST_RETRY_DELAY_MS = 10_000;
const RETRY_DELAY_MAX_MS = 5 * 60_000;

/**
 * Sends outcomes back to the runs that wait for them. Every wait of a run shares one address, so
 * before each send, a repeated one included, the run must still wait at the same node and round.
 */
@Injectable()
export class ReturnStepResultsUseCase implements OnApplicationShutdown {
  private readonly busyConnections = new Set<string>();
  private readonly requestsOnTheirWay = new Set<string>();
  private readonly retryDelays = new Map<string, number>();
  private isStopped = false;

  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REQUEST_REPOSITORY)
    private readonly requestRepository: N8nStepRequestRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
    @Inject(APP_LOGGER) private readonly logger: AppLogger,
  ) {}

  onApplicationShutdown(): void {
    this.isStopped = true;
  }

  /** True while n8n may be taking the result right now. */
  isSending(requestId: string): boolean {
    return this.requestsOnTheirWay.has(requestId);
  }

  /** Never rejects. Ends when every server has answered: do not wait for it. */
  async returnResults(): Promise<void> {
    if (this.isStopped) return;
    const requestsByConnection = new Map<string, N8nStepRequest[]>();
    for (const request of this.requestRepository.listReturning(new Date().toISOString())) {
      const { connectionId } = request.toState();
      if (this.busyConnections.has(connectionId)) continue;
      requestsByConnection.set(connectionId, [
        ...(requestsByConnection.get(connectionId) ?? []),
        request,
      ]);
    }
    await Promise.all(
      [...requestsByConnection].map(async ([connectionId, requests]) => {
        this.busyConnections.add(connectionId);
        try {
          for (const request of requests) await this.returnResult(connectionId, request.id);
        } finally {
          this.busyConnections.delete(connectionId);
        }
      }),
    );
  }

  private async returnResult(connectionId: string, requestId: string): Promise<void> {
    try {
      await this.sendWhileWaiting(connectionId, requestId);
    } catch (error) {
      if (this.isStopped) return;
      this.logger.warn(
        error instanceof AppError ? { requestId, code: error.code } : { requestId, err: error },
        'n8n result not returned',
      );
      this.retryLater(
        requestId,
        error instanceof AppError ? error.message : 'Lỗi nội bộ khi gửi (xem log).',
      );
    }
  }

  private async sendWhileWaiting(connectionId: string, requestId: string): Promise<void> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    const before = this.findReturning(requestId)?.toState();
    if (before === undefined) return;
    const waitingRun = await this.gateway.readWaitingRun(
      revealN8nCredentials(connection, this.secretVault),
      before.executionId,
    );
    // Read again: the user may have given up meanwhile.
    const request = this.findReturning(requestId);
    if (request === undefined) return;
    if (waitingRun?.waitNode !== before.waitNode || waitingRun.waitRound !== before.waitRound) {
      request.settleGoneRun();
      this.saveSettled(request);
      return;
    }
    if (before.encryptedResumeUrl === null) return;
    const resumeUrl = this.secretVault.decryptSecret(before.encryptedResumeUrl);
    request.markSent(new Date());
    this.requestRepository.updateRequest(request);
    this.requestsOnTheirWay.add(requestId);
    const answer = await this.gateway
      .resumeRun(resumeUrl, before.outcome)
      .finally(() => this.requestsOnTheirWay.delete(requestId));
    if (answer === 'unclear') {
      this.retryLater(requestId, 'n8n chưa nhận kết quả.');
      return;
    }
    const sent = this.findReturning(requestId);
    if (sent === undefined) return;
    sent.markReturned();
    this.saveSettled(sent);
  }

  private findReturning(requestId: string): N8nStepRequest | undefined {
    if (this.isStopped) return undefined;
    const request = this.requestRepository.findRequest(requestId);
    return request?.toState().status === 'returning' ? request : undefined;
  }

  private saveSettled(request: N8nStepRequest): void {
    this.requestRepository.updateRequest(request);
    this.retryDelays.delete(request.id);
    this.logger.info(
      { requestId: request.id, status: request.toState().status },
      'n8n result settled',
    );
  }

  private retryLater(requestId: string, reason: string): void {
    const request = this.findReturning(requestId);
    if (request === undefined) return;
    const delay = this.retryDelays.get(requestId) ?? FIRST_RETRY_DELAY_MS;
    this.retryDelays.set(requestId, Math.min(delay * 2, RETRY_DELAY_MAX_MS));
    request.retryReturn(new Date(Date.now() + delay), `Chưa trả được kết quả về n8n: ${reason}`);
    this.requestRepository.updateRequest(request);
  }
}
