import { Inject, Injectable } from '@nestjs/common';
import type { CreatedN8nFlow, N8nFlowDraft } from '@aiteam/contracts';
import { ValidationError } from '../../../../shared/errors/app-error';
import {
  SECRET_VAULT,
  type SecretVault,
} from '../../../providers/application/ports/secret-vault.port';
import { findDraftProblems, toN8nFlow } from '../../domain/flow-draft';
import {
  N8N_CONNECTION_REPOSITORY,
  type N8nConnectionRepository,
} from '../../domain/repositories/n8n-connection.repository';
import {
  N8N_STEP_REPOSITORY,
  type N8nStepRepository,
} from '../../domain/repositories/n8n-step.repository';
import { N8N_GATEWAY, type N8nGateway } from '../ports/n8n-gateway.port';
import {
  buildFlowEditorUrl,
  requireN8nConnection,
  revealN8nCredentials,
} from './n8n-connection-lookup';

@Injectable()
export class CreateN8nFlowUseCase {
  constructor(
    @Inject(N8N_CONNECTION_REPOSITORY)
    private readonly connectionRepository: N8nConnectionRepository,
    @Inject(N8N_STEP_REPOSITORY) private readonly stepRepository: N8nStepRepository,
    @Inject(SECRET_VAULT) private readonly secretVault: SecretVault,
    @Inject(N8N_GATEWAY) private readonly gateway: N8nGateway,
  ) {}

  /** The flow is created turned off: only the user turns it on. */
  async createN8nFlow(connectionId: string, draft: N8nFlowDraft): Promise<CreatedN8nFlow> {
    const connection = requireN8nConnection(this.connectionRepository, connectionId);
    const problems = findDraftProblems(draft, {
      savedStepIds: new Set(this.stepRepository.listSteps().map(({ id }) => id)),
      allowsNewSteps: false,
    });
    if (problems.length > 0) {
      throw new ValidationError(problems.join(' '), {
        code: 'N8N_DRAFT_INVALID',
        hasPrivateMessage: true,
      });
    }
    const credentials = revealN8nCredentials(connection, this.secretVault);
    const { id } = await this.gateway.createFlow(
      credentials,
      toN8nFlow(draft, Intl.DateTimeFormat().resolvedOptions().timeZone),
    );
    return { id, editorUrl: buildFlowEditorUrl(credentials.baseUrl, id) };
  }
}
