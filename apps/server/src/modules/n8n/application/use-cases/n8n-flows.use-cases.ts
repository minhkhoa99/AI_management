import { Inject, Injectable } from '@nestjs/common';
import type { N8nConnectionCheck, N8nFlowList, N8nFlowPermission } from '@aiteam/contracts';
import { AppError } from '../../../../shared/errors/app-error';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_GATEWAY,
  type N8nCredentials,
  type N8nGateway,
  type N8nLatestRun,
} from '../ports/n8n-gateway.port';
import {
  buildFlowEditorUrl,
  requireN8nConnection,
  revealN8nCredentials,
} from './n8n-connection-lookup';

@Injectable()
export class CheckN8nConnectionUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
  ) {}

  /** A server that cannot be used is an answer, not an error. */
  async checkN8nConnection(connectionId: string): Promise<N8nConnectionCheck> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    try {
      await this.gateway.listFlows(revealN8nCredentials(connection, this.secretVault));
      return { ok: true, problem: null };
    } catch (error) {
      if (error instanceof AppError) return { ok: false, problem: error.message };
      throw error;
    }
  }
}

@Injectable()
export class ListN8nFlowsUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
  ) {}

  async listN8nFlows(connectionId: string): Promise<N8nFlowList> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    const credentials = revealN8nCredentials(connection, this.secretVault);
    const [{ flows, truncated }, { runs, runsProblem }] = await Promise.all([
      this.gateway.listFlows(credentials),
      this.readLatestRuns(credentials),
    ]);
    const allowedFlowIds = new Set(this.connectionRepository.listAllowedFlowIds(connectionId));
    const runsByFlow = new Map(runs.map((latestRun) => [latestRun.flowId, latestRun]));
    return {
      flows: flows.map((flow) => {
        const latestRun = runsByFlow.get(flow.id);
        return {
          ...flow,
          lastRun:
            latestRun === undefined
              ? null
              : { status: latestRun.status, startedAt: latestRun.startedAt },
          editorUrl: buildFlowEditorUrl(credentials.baseUrl, flow.id),
          handover: allowedFlowIds.has(flow.id),
        };
      }),
      truncated,
      runsProblem,
    };
  }

  /** The runs are an extra (the key may not allow reading them): the flows are shown anyway. */
  private async readLatestRuns(
    credentials: N8nCredentials,
  ): Promise<{ runs: N8nLatestRun[]; runsProblem: string | null }> {
    try {
      return { runs: await this.gateway.listLatestRuns(credentials), runsProblem: null };
    } catch (error) {
      if (error instanceof AppError) return { runs: [], runsProblem: error.message };
      throw error;
    }
  }
}

@Injectable()
export class ToggleN8nFlowUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
  ) {}

  /** n8n checks the whole flow before turning it on and says what is missing. */
  async toggleN8nFlow(connectionId: string, flowId: string, active: boolean): Promise<void> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    await this.gateway.setFlowActive(
      revealN8nCredentials(connection, this.secretVault),
      flowId,
      active,
    );
  }
}

@Injectable()
export class AllowFlowHandoverUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
  ) {}

  /** Not allowed any more: nothing new is taken, and what was taken still gets its result. */
  async allowFlowHandover(
    connectionId: string,
    flowId: string,
    allowed: boolean,
  ): Promise<N8nFlowPermission> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    if (!allowed) {
      this.connectionRepository.forbidFlow(connectionId, flowId);
      return { waitingRunCount: 0 };
    }
    // Asked first: the key may not allow reading runs, and then nothing would ever be received.
    const waitingRuns = await this.gateway.listWaitingRuns(
      revealN8nCredentials(connection, this.secretVault),
      flowId,
    );
    requireN8nConnection(this.connectionRepository, connectionId);
    this.connectionRepository.allowFlow(connectionId, flowId);
    return { waitingRunCount: waitingRuns.length };
  }
}
