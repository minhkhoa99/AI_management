import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { ProvidersModule } from '../providers/providers.module';
import { N8N_GATEWAY } from './application/ports/n8n-gateway.port';
import { CreateN8nFlowUseCase } from './application/use-cases/create-n8n-flow.use-case';
import {
  CreateN8nConnectionUseCase,
  DeleteN8nConnectionUseCase,
  ListN8nConnectionsUseCase,
  UpdateN8nConnectionUseCase,
} from './application/use-cases/manage-n8n-connection.use-cases';
import {
  AllowFlowHandoverUseCase,
  CheckN8nConnectionUseCase,
  ListN8nFlowsUseCase,
  ToggleN8nFlowUseCase,
} from './application/use-cases/n8n-flows.use-cases';
import { ProposeN8nFlowUseCase } from './application/use-cases/propose-n8n-flow.use-case';
import { AnswerStepRequestsUseCase } from './application/use-cases/answer-step-requests.use-case';
import {
  DeleteN8nStepUseCase,
  ListN8nStepsUseCase,
  SaveN8nStepUseCase,
} from './application/use-cases/manage-n8n-step.use-cases';
import { ReturnStepResultsUseCase } from './application/use-cases/return-step-results.use-case';
import {
  DecideStepRequestUseCase,
  ListStepRequestsUseCase,
} from './application/use-cases/step-requests.use-cases';
import { N8nTaskOutbox } from './application/use-cases/n8n-task-outbox';
import { SettleDepartmentRequestsUseCase } from './application/use-cases/settle-department-requests.use-case';
import { StartDepartmentRequestsUseCase } from './application/use-cases/start-department-requests.use-case';
import { StepRequestQueue } from './application/use-cases/step-request-queue';
import { ReceiveHandoversUseCase } from './application/use-cases/receive-handovers.use-case';
import { N8N_CONNECTION_REPOSITORY } from './domain/repositories/n8n-connection.repository';
import { N8N_STEP_REPOSITORY } from './domain/repositories/n8n-step.repository';
import { N8N_STEP_REQUEST_REPOSITORY } from './domain/repositories/n8n-step-request.repository';
import { HttpN8nGateway } from './infrastructure/adapters/http-n8n.gateway';
import { SqliteN8nConnectionRepository } from './infrastructure/persistence/sqlite-n8n-connection.repository';
import { N8nHandoversTrigger } from './infrastructure/adapters/n8n-handovers.trigger';
import { SqliteN8nStepRepository } from './infrastructure/persistence/sqlite-n8n-step.repository';
import { SqliteN8nStepRequestRepository } from './infrastructure/persistence/sqlite-n8n-step-request.repository';
import { N8nConnectionsController } from './presentation/controllers/n8n-connections.controller';
import { N8nFlowsController } from './presentation/controllers/n8n-flows.controller';
import { N8nStepRequestsController } from './presentation/controllers/n8n-step-requests.controller';
import { N8nStepsController } from './presentation/controllers/n8n-steps.controller';

/** The user's n8n servers: their flows, and flows drafted by AI. aiteam only calls out to them. */
@Module({
  imports: [AutomationModule, OrchestrationModule, ProvidersModule],
  controllers: [
    N8nConnectionsController,
    N8nFlowsController,
    N8nStepsController,
    N8nStepRequestsController,
  ],
  providers: [
    { provide: N8N_CONNECTION_REPOSITORY, useClass: SqliteN8nConnectionRepository },
    { provide: N8N_STEP_REPOSITORY, useClass: SqliteN8nStepRepository },
    { provide: N8N_STEP_REQUEST_REPOSITORY, useClass: SqliteN8nStepRequestRepository },
    { provide: N8N_GATEWAY, useClass: HttpN8nGateway },
    ListN8nConnectionsUseCase,
    CreateN8nConnectionUseCase,
    UpdateN8nConnectionUseCase,
    DeleteN8nConnectionUseCase,
    CheckN8nConnectionUseCase,
    ListN8nFlowsUseCase,
    ToggleN8nFlowUseCase,
    AllowFlowHandoverUseCase,
    ProposeN8nFlowUseCase,
    CreateN8nFlowUseCase,
    ReceiveHandoversUseCase,
    ListN8nStepsUseCase,
    SaveN8nStepUseCase,
    DeleteN8nStepUseCase,
    StepRequestQueue,
    AnswerStepRequestsUseCase,
    N8nTaskOutbox,
    StartDepartmentRequestsUseCase,
    SettleDepartmentRequestsUseCase,
    ReturnStepResultsUseCase,
    ListStepRequestsUseCase,
    DecideStepRequestUseCase,
    N8nHandoversTrigger,
  ],
})
export class N8nModule {}
