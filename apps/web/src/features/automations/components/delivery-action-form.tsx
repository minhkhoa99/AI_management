'use client';

import { type FormEvent, useState } from 'react';
import {
  DELIVERY_ACTION_KINDS,
  type DeliveryAction,
  type DeliveryActionConfig,
  type DeliveryField,
  YOUTUBE_CLIENT_SECRET,
  saveDeliveryActionRequestSchema,
} from '@aiteam/contracts';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import { saveDeliveryAction } from '../automations-api';
import {
  describeSecretValue,
  formatPairs,
  listStoredSecrets,
  parsePairs,
  type SecretDraft,
  startDraft,
} from '../delivery-action-draft';
import { ACTION_KIND_LABELS } from '../schedule-labels';
import styles from './automations.module.css';

type HttpConfig = Extract<DeliveryActionConfig, { kind: 'http' }>;
type EmailConfig = Extract<DeliveryActionConfig, { kind: 'email' }>;

type YoutubeConfig = Extract<DeliveryActionConfig, { kind: 'youtube' }>;

const SMTP_PASSWORD = 'password';

interface DeliveryActionFormProps {
  /** null: create an action. */
  editedAction: DeliveryAction | null;
  onClose: () => void;
}

export function DeliveryActionForm({ editedAction, onClose }: DeliveryActionFormProps) {
  const [name, setName] = useState(editedAction?.name ?? '');
  const [draft, setDraft] = useState<Pick<DeliveryAction, 'config' | 'fields' | 'dedupeFields'>>(
    editedAction ?? startDraft('http'),
  );
  const [secrets, setSecrets] = useState<SecretDraft[]>(listStoredSecrets(editedAction));
  const [formError, setFormError] = useState<string | null>(null);
  const { outcome, isPending, performAction } = useActionOutcome();
  const { config, fields, dedupeFields } = draft;
  const isDedupeLocked = editedAction?.dedupeLocked ?? false;

  const changeDraft = (changes: Partial<typeof draft>) => {
    setDraft((previous) => ({ ...previous, ...changes }));
    setFormError(null);
  };
  const changeField = (index: number, changes: Partial<DeliveryField>) => {
    const previousName = fields[index]?.name;
    const newName = changes.name;
    changeDraft({
      ...(config.kind === 'youtube' && config.videoField === previousName && newName !== undefined
        ? { config: { ...config, videoField: newName } }
        : {}),
      fields: fields.map((field, at) => (at === index ? { ...field, ...changes } : field)),
      dedupeFields: dedupeFields.map((key) =>
        key === previousName && changes.name !== undefined ? changes.name : key,
      ),
    });
  };
  const changeSecret = (index: number, changes: Partial<SecretDraft>) =>
    setSecrets(secrets.map((secret, at) => (at === index ? { ...secret, ...changes } : secret)));

  /** Kinds with one fixed secret: the user types only its value. */
  const setOnlySecret = (secretName: string, value: string) =>
    setSecrets([
      {
        hint: null,
        isStored: false,
        ...secrets.find((secret) => secret.name === secretName),
        name: secretName,
        value,
      },
    ]);

  const submitAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const usedSecrets =
      config.kind === 'email' && config.username === ''
        ? []
        : secrets.map((secret) => ({
            name: secret.name,
            ...(secret.value === '' ? {} : { value: secret.value }),
          }));
    const parsed = saveDeliveryActionRequestSchema.safeParse({
      name,
      config,
      fields,
      dedupeFields,
      secrets: usedSecrets,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Dữ liệu chưa hợp lệ.');
      return;
    }
    setFormError(null);
    const saved = await performAction(
      () => saveDeliveryAction(editedAction?.id ?? null, parsed.data),
      () => null,
    );
    if (saved !== undefined) onClose();
  };

  return (
    <InlinePanel
      title={editedAction === null ? 'Tạo hành động gửi' : `Sửa hành động ${editedAction.name}`}
      emphasised
    >
      <form
        onSubmit={(event) => void submitAction(event)}
        className={styles.formStack}
        autoComplete="off"
      >
        {editedAction === null && (
          <fieldset className={styles.choices}>
            <legend>Gửi bằng cách nào</legend>
            {DELIVERY_ACTION_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={controlStyles.pillButton}
                aria-pressed={config.kind === kind}
                onClick={() => {
                  if (config.kind === kind) return;
                  changeDraft(startDraft(kind));
                  setSecrets([]);
                }}
              >
                {ACTION_KIND_LABELS[kind]}
              </button>
            ))}
          </fieldset>
        )}
        <label className={controlStyles.field}>
          Tên hành động
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Đăng bài lên trang"
            className={controlStyles.fieldInput}
          />
        </label>

        <fieldset className={styles.choices}>
          <legend>
            Trường dữ liệu agent phải viết (tick “Khoá” để chống trùng theo trường đó)
          </legend>
          {fields.map((field, index) => (
            <div key={index} className={styles.fieldRow}>
              <input
                type="text"
                aria-label={`Tên trường ${index + 1}`}
                value={field.name}
                onChange={(event) => changeField(index, { name: event.target.value })}
                className={controlStyles.fieldInput}
              />
              <select
                aria-label={`Kiểu trường ${index + 1}`}
                value={field.kind}
                onChange={(event) =>
                  changeField(index, { kind: event.target.value === 'file' ? 'file' : 'text' })
                }
                className={controlStyles.fieldInput}
              >
                <option value="text">Chữ</option>
                <option value="file">File</option>
              </select>
              <input
                type="text"
                aria-label={`Mô tả trường ${index + 1}`}
                placeholder="Mô tả cho agent"
                value={field.description}
                onChange={(event) => changeField(index, { description: event.target.value })}
                className={controlStyles.fieldInput}
              />
              <label>
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(event) => changeField(index, { required: event.target.checked })}
                />{' '}
                Bắt buộc
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={dedupeFields.includes(field.name)}
                  disabled={isDedupeLocked || field.kind === 'file'}
                  onChange={(event) =>
                    changeDraft({
                      dedupeFields: event.target.checked
                        ? [...dedupeFields, field.name]
                        : dedupeFields.filter((key) => key !== field.name),
                    })
                  }
                />{' '}
                Khoá
              </label>
              <button
                type="button"
                className={controlStyles.pillButton}
                aria-label={`Bỏ trường ${field.name}`}
                onClick={() =>
                  changeDraft({
                    fields: fields.filter((_, at) => at !== index),
                    dedupeFields: dedupeFields.filter((key) => key !== field.name),
                  })
                }
              >
                Bỏ
              </button>
            </div>
          ))}
          <button
            type="button"
            className={controlStyles.pillButton}
            onClick={() =>
              changeDraft({
                fields: [...fields, { name: '', kind: 'text', required: true, description: '' }],
              })
            }
          >
            Thêm trường
          </button>
        </fieldset>
        <p className={styles.mutedText}>
          {isDedupeLocked
            ? 'Đã có nội dung đi qua hành động này nên khoá chống trùng không đổi được. Muốn khác thì tạo hành động mới.'
            : dedupeFields.length === 0
              ? 'Chưa chọn khoá: chỉ bỏ qua khi toàn bộ nội dung giống hệt lần đã gửi.'
              : `Mỗi giá trị ${dedupeFields.join(' + ')} chỉ được gửi một lần.`}{' '}
          Dùng {'{{ten_truong}}'} để đặt giá trị vào các mẫu bên dưới.
        </p>

        {config.kind === 'http' && (
          <HttpFields config={config} onChange={(next) => changeDraft({ config: next })} />
        )}
        {config.kind === 'email' && (
          <EmailFields
            config={config}
            password={secrets.find((secret) => secret.name === SMTP_PASSWORD)}
            onChange={(next) => changeDraft({ config: next })}
            onPasswordChange={(value) => setOnlySecret(SMTP_PASSWORD, value)}
          />
        )}
        {config.kind === 'youtube' && (
          <YoutubeFields
            config={config}
            clientSecret={secrets.find((secret) => secret.name === YOUTUBE_CLIENT_SECRET)}
            onChange={(next) => changeDraft({ config: next })}
            onSecretChange={(value) => setOnlySecret(YOUTUBE_CLIENT_SECRET, value)}
          />
        )}
        {config.kind === 'command' && (
          <>
            <label className={controlStyles.field}>
              Lệnh
              <input
                type="text"
                value={config.command}
                onChange={(event) =>
                  changeDraft({ config: { kind: 'command', command: event.target.value } })
                }
                placeholder="node D:\scripts\dang-bai.js"
                className={controlStyles.fieldInput}
              />
            </label>
            <p className={styles.mutedText}>
              Lệnh chạy bằng quyền của bạn, ở thư mục người dùng, tối đa 10 phút. Nhận một mục dạng
              JSON {'{"deliveryId", "fields", "files"}'} qua stdin, bí mật qua biến
              AITEAM_SECRET_TEN. Mã thoát 0: đã gửi; 10: chắc chắn chưa gửi, sẽ thử lại; mã khác:
              cần bạn kiểm tra.
            </p>
          </>
        )}

        {(config.kind === 'http' || config.kind === 'command') && (
          <fieldset className={styles.choices}>
            <legend>
              Bí mật (token, khoá API)
              {config.kind === 'http' ? ', dùng trong mẫu bằng {{secret.ten}}' : ''}
            </legend>
            {secrets.map((secret, index) => (
              <div key={index} className={styles.fieldRow}>
                <input
                  type="text"
                  aria-label={`Tên bí mật ${index + 1}`}
                  placeholder="token"
                  value={secret.name}
                  readOnly={secret.isStored}
                  onChange={(event) => changeSecret(index, { name: event.target.value })}
                  className={controlStyles.fieldInput}
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  aria-label={`Giá trị bí mật ${index + 1}`}
                  placeholder={describeSecretValue(secret)}
                  value={secret.value}
                  onChange={(event) => changeSecret(index, { value: event.target.value })}
                  className={controlStyles.fieldInput}
                />
                <button
                  type="button"
                  className={controlStyles.pillButton}
                  aria-label={`Bỏ bí mật ${secret.name}`}
                  onClick={() => setSecrets(secrets.filter((_, at) => at !== index))}
                >
                  Bỏ
                </button>
              </div>
            ))}
            <button
              type="button"
              className={controlStyles.pillButton}
              onClick={() =>
                setSecrets([...secrets, { name: '', value: '', hint: null, isStored: false }])
              }
            >
              Thêm bí mật
            </button>
          </fieldset>
        )}

        {formError !== null && (
          <span role="alert" className={controlStyles.fieldError}>
            {formError}
          </span>
        )}
        <StatusNotice outcome={outcome} />
        <div className={controlStyles.buttonRow}>
          <button type="submit" className={controlStyles.primaryButton} disabled={isPending}>
            Lưu hành động
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Huỷ
          </button>
        </div>
      </form>
    </InlinePanel>
  );
}

const BODY_LABELS: Record<HttpConfig['body']['kind'], string> = {
  json: 'JSON',
  form: 'Form',
  multipart: 'Multipart (có file)',
  none: 'Không có thân',
};

function HttpFields({
  config,
  onChange,
}: {
  config: HttpConfig;
  onChange: (config: HttpConfig) => void;
}) {
  const { body } = config;
  // Kept as typed: parsing back on every key would eat a half-written line.
  const [headerText, setHeaderText] = useState(formatPairs(config.headers));
  const [pairText, setPairText] = useState('fields' in body ? formatPairs(body.fields) : '');

  const chooseBody = (kind: string) => {
    if (kind === 'json') onChange({ ...config, body: { kind, template: '{}' } });
    else if (kind === 'none') onChange({ ...config, body: { kind } });
    else if (kind === 'form' || kind === 'multipart') {
      onChange({ ...config, body: { kind, fields: parsePairs(pairText) } });
    }
  };

  return (
    <>
      <div className={styles.formGrid}>
        <label className={controlStyles.field}>
          Phương thức
          <select
            value={config.method}
            onChange={(event) => {
              const method = (['POST', 'PUT', 'PATCH', 'GET'] as const).find(
                (candidate) => candidate === event.target.value,
              );
              if (method === undefined) return;
              onChange({ ...config, method, body: method === 'GET' ? { kind: 'none' } : body });
            }}
            className={controlStyles.fieldInput}
          >
            <option>POST</option>
            <option>PUT</option>
            <option>PATCH</option>
            <option>GET</option>
          </select>
        </label>
        <label className={controlStyles.field}>
          Thân yêu cầu
          <select
            value={body.kind}
            disabled={config.method === 'GET'}
            onChange={(event) => chooseBody(event.target.value)}
            className={controlStyles.fieldInput}
          >
            {Object.entries(BODY_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={controlStyles.field}>
        URL
        <input
          type="text"
          value={config.url}
          onChange={(event) => onChange({ ...config, url: event.target.value })}
          placeholder="https://api.example.com/posts"
          className={controlStyles.fieldInput}
        />
      </label>
      <label className={controlStyles.field}>
        Header, mỗi dòng một “Tên: giá trị”
        <textarea
          rows={2}
          value={headerText}
          onChange={(event) => {
            setHeaderText(event.target.value);
            onChange({ ...config, headers: parsePairs(event.target.value) });
          }}
          placeholder="Authorization: Bearer {{secret.token}}"
          className={`${controlStyles.fieldInput} ${styles.codeArea}`}
        />
      </label>
      {body.kind === 'json' && (
        <label className={controlStyles.field}>
          Mẫu JSON (đặt {'{{…}}'} trong dấu nháy)
          <textarea
            rows={5}
            value={body.template}
            onChange={(event) =>
              onChange({ ...config, body: { kind: 'json', template: event.target.value } })
            }
            className={`${controlStyles.fieldInput} ${styles.codeArea}`}
          />
        </label>
      )}
      {(body.kind === 'form' || body.kind === 'multipart') && (
        <label className={controlStyles.field}>
          Các trường của form, mỗi dòng một “ten: giá trị”
          <textarea
            rows={4}
            value={pairText}
            onChange={(event) => {
              setPairText(event.target.value);
              onChange({
                ...config,
                body: { kind: body.kind, fields: parsePairs(event.target.value) },
              });
            }}
            placeholder={body.kind === 'multipart' ? 'photo: {{anh}}' : 'message: {{noi_dung}}'}
            className={`${controlStyles.fieldInput} ${styles.codeArea}`}
          />
        </label>
      )}
    </>
  );
}

function EmailFields({
  config,
  password,
  onChange,
  onPasswordChange,
}: {
  config: EmailConfig;
  password: SecretDraft | undefined;
  onChange: (config: EmailConfig) => void;
  onPasswordChange: (value: string) => void;
}) {
  const textField = (
    key: 'host' | 'username' | 'from' | 'fromName' | 'to' | 'subject',
    label: string,
    placeholder: string,
  ) => (
    <label className={controlStyles.field}>
      {label}
      <input
        type="text"
        value={config[key]}
        onChange={(event) => onChange({ ...config, [key]: event.target.value })}
        placeholder={placeholder}
        className={controlStyles.fieldInput}
      />
    </label>
  );
  return (
    <>
      <div className={styles.formGrid}>
        {textField('host', 'Máy chủ SMTP', 'smtp.gmail.com')}
        <label className={controlStyles.field}>
          Bảo mật
          <select
            value={config.security}
            onChange={(event) => {
              const security = (['tls', 'starttls', 'none'] as const).find(
                (candidate) => candidate === event.target.value,
              );
              if (security === undefined) return;
              const port = { tls: 465, starttls: 587, none: 25 }[security];
              onChange({ ...config, security, port });
            }}
            className={controlStyles.fieldInput}
          >
            <option value="tls">TLS (cổng 465)</option>
            <option value="starttls">STARTTLS (cổng 587)</option>
            <option value="none">Không mã hoá (chỉ localhost)</option>
          </select>
        </label>
        <label className={controlStyles.field}>
          Cổng
          <input
            type="number"
            min={1}
            max={65535}
            value={config.port}
            onChange={(event) => onChange({ ...config, port: Number(event.target.value) })}
            className={controlStyles.fieldInput}
          />
        </label>
        {textField('username', 'Tài khoản', 'ban@gmail.com')}
        <label className={controlStyles.field}>
          Mật khẩu
          <input
            type="password"
            autoComplete="new-password"
            value={password?.value ?? ''}
            onChange={(event) => onPasswordChange(event.target.value)}
            placeholder={describeSecretValue(password)}
            className={controlStyles.fieldInput}
          />
        </label>
        {textField('from', 'Email người gửi', 'ban@gmail.com')}
        {textField('fromName', 'Tên người gửi', 'Nguyễn Văn A')}
        {textField('to', 'Gửi đến', '{{email}}')}
      </div>
      <p className={styles.mutedText}>
        Gmail cần mật khẩu ứng dụng (App password), không dùng mật khẩu đăng nhập. Mọi trường kiểu
        File được đính kèm vào email.
      </p>
      {textField('subject', 'Tiêu đề', '{{tieu_de}}')}
      <label className={controlStyles.field}>
        Nội dung
        <textarea
          rows={5}
          value={config.body}
          onChange={(event) => onChange({ ...config, body: event.target.value })}
          className={`${controlStyles.fieldInput} ${styles.textArea}`}
        />
      </label>
    </>
  );
}

function YoutubeFields({
  config,
  clientSecret,
  onChange,
  onSecretChange,
}: {
  config: YoutubeConfig;
  clientSecret: SecretDraft | undefined;
  onChange: (config: YoutubeConfig) => void;
  onSecretChange: (value: string) => void;
}) {
  return (
    <>
      <p className={styles.mutedText}>
        Trong Google Cloud của bạn: bật YouTube Data API v3, tạo OAuth client loại Desktop app, rồi
        chuyển ứng dụng sang “In production” (để “Testing” thì 7 ngày phải kết nối lại). Lưu xong,
        bấm Kết nối ở thẻ hành động.
      </p>
      <div className={styles.formGrid}>
        <label className={controlStyles.field}>
          Client ID
          <input
            type="text"
            value={config.clientId}
            onChange={(event) => onChange({ ...config, clientId: event.target.value })}
            placeholder="….apps.googleusercontent.com"
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Client secret
          <input
            type="password"
            autoComplete="new-password"
            value={clientSecret?.value ?? ''}
            onChange={(event) => onSecretChange(event.target.value)}
            placeholder={describeSecretValue(clientSecret)}
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Hiển thị
          <select
            value={config.privacyStatus}
            onChange={(event) => {
              const privacyStatus = (['private', 'unlisted', 'public'] as const).find(
                (candidate) => candidate === event.target.value,
              );
              if (privacyStatus !== undefined) onChange({ ...config, privacyStatus });
            }}
            className={controlStyles.fieldInput}
          >
            <option value="private">Riêng tư</option>
            <option value="unlisted">Không công khai (có link)</option>
            <option value="public">Công khai</option>
          </select>
        </label>
        <label className={controlStyles.field}>
          Tiêu đề
          <input
            type="text"
            value={config.title}
            onChange={(event) => onChange({ ...config, title: event.target.value })}
            className={controlStyles.fieldInput}
          />
        </label>
        <label className={controlStyles.field}>
          Thẻ
          <input
            type="text"
            value={config.tags}
            onChange={(event) => onChange({ ...config, tags: event.target.value })}
            className={controlStyles.fieldInput}
          />
        </label>
      </div>
      <label className={controlStyles.field}>
        Mô tả
        <textarea
          rows={3}
          value={config.description}
          onChange={(event) => onChange({ ...config, description: event.target.value })}
          className={`${controlStyles.fieldInput} ${styles.textArea}`}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={config.containsSyntheticMedia}
          onChange={(event) =>
            onChange({ ...config, containsSyntheticMedia: event.target.checked })
          }
        />{' '}
        Khai báo có nội dung do AI tạo hoặc chỉnh sửa trông như thật
      </label>
      <label>
        <input
          type="checkbox"
          checked={config.madeForKids}
          onChange={(event) => onChange({ ...config, madeForKids: event.target.checked })}
        />{' '}
        Video dành cho trẻ em
      </label>
    </>
  );
}
