import { AGENT_PROVIDERS, type AgentProvider } from '@aiteam/contracts';
import { useApiQuery } from '../../../shared/api/use-api-query';
import { controlStyles } from '../../../shared/ui/controls';
import { PROVIDER_PRESENTATION } from '../../organization/organization-labels';
import { LocalEngineModelField } from '../../providers/components/local-engine-model-field';
import { loadProviderConnections } from '../../providers/providers-api';
import styles from './org-screen.module.css';

export interface EngineChoice {
  provider: AgentProvider;
  /** Only for custom_api; '' otherwise. */
  connectionId: string;
  model: string;
}

export const DEFAULT_ENGINE_CHOICE: EngineChoice = {
  provider: 'codex',
  connectionId: '',
  model: '',
};

export function toEngineRequest({ provider, connectionId, model }: EngineChoice) {
  return {
    provider,
    ...(provider === 'custom_api' ? { connectionId } : {}),
    model: model.trim() === '' ? undefined : model.trim(),
  };
}

/** Which engine (and API connection, model) new members use. */
export function EngineFields({
  choice,
  onChange,
}: {
  choice: EngineChoice;
  onChange: (choice: EngineChoice) => void;
}) {
  const connections = useApiQuery('provider-connections', loadProviderConnections);
  const connectionList = connections.status === 'success' ? connections.result : [];
  const selectedConnection = connectionList.find(
    (connection) => connection.id === choice.connectionId,
  );

  const pickConnection = (connectionId: string | undefined): EngineChoice => {
    const connection = connectionList.find((candidate) => candidate.id === connectionId);
    return {
      provider: 'custom_api',
      connectionId: connection?.id ?? '',
      model: connection?.defaultModel ?? connection?.models[0] ?? '',
    };
  };
  const pickProvider = (provider: AgentProvider): EngineChoice =>
    provider === 'custom_api'
      ? pickConnection(connectionList[0]?.id)
      : { provider, connectionId: '', model: '' };

  return (
    <>
      <label className={controlStyles.field}>
        Bộ não (provider)
        <select
          value={choice.provider}
          onChange={(event) => onChange(pickProvider(event.target.value as AgentProvider))}
          className={controlStyles.fieldInput}
        >
          {AGENT_PROVIDERS.map((providerOption) => {
            const unavailable = providerOption === 'custom_api' && connectionList.length === 0;
            return (
              <option key={providerOption} value={providerOption} disabled={unavailable}>
                {PROVIDER_PRESENTATION[providerOption].label}
                {unavailable ? ' (thêm kết nối ở Cài đặt API trước)' : ''}
              </option>
            );
          })}
        </select>
      </label>
      {choice.provider !== 'custom_api' && (
        <LocalEngineModelField
          key={choice.provider}
          engine={choice.provider}
          value={choice.model}
          onChange={(model) => onChange({ ...choice, model })}
        />
      )}
      {choice.provider === 'custom_api' && (
        <div className={styles.brainGrid}>
          <label className={controlStyles.field}>
            Kết nối API
            <select
              value={choice.connectionId}
              onChange={(event) => onChange(pickConnection(event.target.value))}
              className={controlStyles.fieldInput}
            >
              {connectionList.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name}
                </option>
              ))}
            </select>
          </label>
          <label className={controlStyles.field}>
            Model
            <select
              value={choice.model}
              onChange={(event) => onChange({ ...choice, model: event.target.value })}
              className={`${controlStyles.fieldInput} ${styles.monoInput}`}
            >
              {(selectedConnection?.models ?? []).map((modelOption) => (
                <option key={modelOption} value={modelOption}>
                  {modelOption}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </>
  );
}
