import { DisplayName } from '../../../../shared/domain/display-name';
import { ValidationError } from '../../../../shared/errors/app-error';

export interface N8nConnectionState {
  id: string;
  name: string;
  /** Normalised: no trailing slash. */
  baseUrl: string;
  encryptedKey: string;
  keyHint: string | null;
}

export interface N8nConnectionDetails {
  name: string;
  baseUrl: string;
}

export interface StoredN8nKey {
  encryptedKey: string;
  keyHint: string | null;
}

/** An n8n server of the user and the key aiteam calls it with. */
export class N8nConnection {
  private constructor(private state: N8nConnectionState) {}

  static createNew(id: string, details: N8nConnectionDetails, key: StoredN8nKey): N8nConnection {
    return new N8nConnection({ id, ...normaliseDetails(details), ...key });
  }

  static restore(state: N8nConnectionState): N8nConnection {
    return new N8nConnection({ ...state });
  }

  /**
   * Without a new key the stored one is kept, except when the origin changes: a key is never
   * silently sent to another server, nor over http after https. Returns whether the address changed.
   */
  updateDetails(details: N8nConnectionDetails, newKey: StoredN8nKey | null): boolean {
    const normalised = normaliseDetails(details);
    const originChanged = new URL(normalised.baseUrl).origin !== new URL(this.state.baseUrl).origin;
    if (newKey === null && originChanged) {
      throw new ValidationError('Đổi máy chủ n8n thì phải nhập lại API key.', {
        code: 'API_KEY_REQUIRED_FOR_NEW_HOST',
      });
    }
    const addressChanged = normalised.baseUrl !== this.state.baseUrl;
    this.state = { ...this.state, ...normalised, ...(newKey ?? {}) };
    return addressChanged;
  }

  toState(): N8nConnectionState {
    return { ...this.state };
  }
}

function normaliseDetails(details: N8nConnectionDetails): N8nConnectionDetails {
  return {
    name: DisplayName.parse(details.name, 60, 'CONNECTION_NAME_INVALID').text,
    baseUrl: details.baseUrl.trim().replace(/\/+$/, ''),
  };
}
