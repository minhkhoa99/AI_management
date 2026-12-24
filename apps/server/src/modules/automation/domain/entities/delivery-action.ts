import {
  type DeliveryActionConfig,
  type DeliveryField,
  type SaveDeliveryActionRequest,
  splitActionUrl,
  YOUTUBE_REFRESH_TOKEN,
} from '@aiteam/contracts';
import { ConflictError, ValidationError } from '../../../../shared/errors/app-error';

export interface StoredSecret {
  name: string;
  encryptedValue: string;
  hint: string | null;
}

export interface DeliveryActionState {
  id: string;
  name: string;
  config: DeliveryActionConfig;
  fields: DeliveryField[];
  dedupeFields: string[];
  secrets: StoredSecret[];
  /** YouTube: the channel its refresh token belongs to. */
  accountLabel: string | null;
  archived: boolean;
}

/** One way to send things, configured by the user and shared by schedules. */
export class DeliveryAction {
  private constructor(private state: DeliveryActionState) {}

  static createNew(
    id: string,
    request: SaveDeliveryActionRequest,
    encryptSecret: (value: string) => Omit<StoredSecret, 'name'>,
  ): DeliveryAction {
    const action = new DeliveryAction({
      id,
      name: request.name,
      config: request.config,
      fields: request.fields,
      dedupeFields: request.dedupeFields,
      secrets: [],
      accountLabel: null,
      archived: false,
    });
    action.state.secrets = action.mergeSecrets(request, encryptSecret, false);
    return action;
  }

  static restore(state: DeliveryActionState): DeliveryAction {
    return new DeliveryAction({ ...state });
  }

  changeConfiguration(
    request: SaveDeliveryActionRequest,
    encryptSecret: (value: string) => Omit<StoredSecret, 'name'>,
    hasHistory: boolean,
  ): void {
    const { config, dedupeFields } = this.state;
    if (request.config.kind !== config.kind) {
      throw new ConflictError('Không đổi được loại hành động. Tạo hành động mới.', {
        code: 'DELIVERY_ACTION_KIND_FIXED',
      });
    }
    if (hasHistory && !sameMembers(request.dedupeFields, dedupeFields)) {
      throw new ConflictError(
        'Hành động đã gửi rồi nên không đổi được khoá chống trùng. Tạo hành động mới.',
        { code: 'DELIVERY_DEDUPE_LOCKED' },
      );
    }
    const destinationChanged = destinationOf(request.config) !== destinationOf(config);
    const secrets = this.mergeSecrets(request, encryptSecret, destinationChanged);
    // The sign-in belongs to the Google client it was made with.
    const signIn = destinationChanged
      ? undefined
      : this.state.secrets.find((secret) => secret.name === YOUTUBE_REFRESH_TOKEN);
    const isConnected = config.kind === 'youtube' && signIn !== undefined;
    this.state = {
      ...this.state,
      name: request.name,
      config: request.config,
      fields: request.fields,
      dedupeFields: request.dedupeFields,
      secrets: isConnected ? [...secrets, signIn] : secrets,
      accountLabel: isConnected ? this.state.accountLabel : null,
    };
  }

  /** Stores a finished sign-in, unless the action uses another Google client by now. */
  connectAccount(clientId: string, encryptedRefreshToken: string, accountLabel: string): void {
    const { config, secrets } = this.state;
    if (config.kind !== 'youtube' || config.clientId !== clientId) {
      throw new ConflictError('Hành động đã đổi trong lúc đăng nhập. Kết nối lại.', {
        code: 'DELIVERY_ACTION_CHANGED',
      });
    }
    this.state.secrets = [
      ...secrets.filter((secret) => secret.name !== YOUTUBE_REFRESH_TOKEN),
      { name: YOUTUBE_REFRESH_TOKEN, encryptedValue: encryptedRefreshToken, hint: null },
    ];
    this.state.accountLabel = accountLabel;
  }

  /** Kept for its history only: the stored secrets are not needed any more. */
  archive(): void {
    this.state.secrets = [];
    this.state.archived = true;
  }

  get id(): string {
    return this.state.id;
  }

  toState(): DeliveryActionState {
    return { ...this.state };
  }

  /** A stored secret never follows the action to another host. */
  private mergeSecrets(
    request: SaveDeliveryActionRequest,
    encryptSecret: (value: string) => Omit<StoredSecret, 'name'>,
    destinationChanged: boolean,
  ): StoredSecret[] {
    return request.secrets.map(({ name, value }) => {
      if (value !== undefined) return { name, ...encryptSecret(value) };
      const stored = this.state.secrets.find((secret) => secret.name === name);
      if (stored === undefined || destinationChanged) {
        throw new ValidationError(
          stored === undefined
            ? `Nhập giá trị cho bí mật "${name}".`
            : `Máy chủ đã đổi: nhập lại bí mật "${name}".`,
          { code: 'DELIVERY_SECRET_REQUIRED' },
        );
      }
      return stored;
    });
  }
}

function destinationOf(config: DeliveryActionConfig): string {
  switch (config.kind) {
    case 'http':
      return splitActionUrl(config.url)?.origin ?? '';
    case 'email':
      return `${config.host.toLowerCase()}:${config.port}/${config.security}`;
    case 'youtube':
      return config.clientId;
    case 'command':
      return '';
  }
}

function sameMembers(first: readonly string[], second: readonly string[]): boolean {
  return JSON.stringify([...first].sort()) === JSON.stringify([...second].sort());
}
