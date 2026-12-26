import { Module } from '@nestjs/common';
import { ProvidersModule } from '../providers/providers.module';
import {
  CreateN8nConnectionUseCase,
  DeleteN8nConnectionUseCase,
  ListN8nConnectionsUseCase,
  UpdateN8nConnectionUseCase,
} from './application/use-cases/manage-n8n-connection.use-cases';
import { N8N_CONNECTION_REPOSITORY } from './domain/repositories/n8n-connection.repository';
import { SqliteN8nConnectionRepository } from './infrastructure/persistence/sqlite-n8n-connection.repository';
import { N8nConnectionsController } from './presentation/controllers/n8n-connections.controller';

/** The user's n8n servers: their flows, and flows drafted by AI. aiteam only calls out to them. */
@Module({
  imports: [ProvidersModule],
  controllers: [N8nConnectionsController],
  providers: [
    { provide: N8N_CONNECTION_REPOSITORY, useClass: SqliteN8nConnectionRepository },
    ListN8nConnectionsUseCase,
    CreateN8nConnectionUseCase,
    UpdateN8nConnectionUseCase,
    DeleteN8nConnectionUseCase,
  ],
})
export class N8nModule {}
