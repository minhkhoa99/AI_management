'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AITEAM_STEP_TYPE,
  type CreatedN8nFlow,
  N8N_FEEDBACK_MAX_LENGTH,
  N8N_GOAL_MAX_LENGTH,
  type N8nConnection,
  type N8nFlowProposal,
  proposeN8nFlowRequestSchema,
} from '@aiteam/contracts';
import { ApiRequestError } from '../../../shared/api/api-client';
import { controlStyles, InlinePanel, StatusNotice } from '../../../shared/ui/controls';
import { useActionOutcome } from '../../../shared/ui/use-action-outcome';
import {
  DEFAULT_ENGINE_CHOICE,
  type EngineChoice,
  EngineFields,
  toEngineRequest,
} from '../../org/components/engine-fields';
import { createN8nFlow, proposeN8nFlow } from '../n8n-api';
import { describeNextSteps, putSavedStep } from '../n8n-labels';
import { N8nStepForm } from './n8n-step-form';
import styles from './n8n.module.css';

/** AI drafts a flow; the user reads it, corrects it in words, then creates it turned off. */
export function N8nFlowAiPanel({
  connection,
  onClose,
}: {
  connection: N8nConnection;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState('');
  const [feedback, setFeedback] = useState('');
  const [engine, setEngine] = useState<EngineChoice>(DEFAULT_ENGINE_CHOICE);
  const [proposal, setProposal] = useState<N8nFlowProposal | null>(null);
  const [created, setCreated] = useState<CreatedN8nFlow | null>(null);
  /** Name of the draft's step that is being saved. */
  const [savedNodeName, setSavedNodeName] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const drafting = useActionOutcome();
  const creating = useActionOutcome();
  const isPending = drafting.isPending || creating.isPending;
  // Closing the panel unmounts it and stops the AI.
  const question = useRef<AbortController | null>(null);
  useEffect(() => () => question.current?.abort(), []);

  const askForFlow = async (event: FormEvent, revisedProposal: N8nFlowProposal | null) => {
    event.preventDefault();
    const parsed = proposeN8nFlowRequestSchema.safeParse({
      goal,
      ...toEngineRequest(engine),
      ...(revisedProposal === null ? {} : { revision: { draft: revisedProposal.draft, feedback } }),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Kiểm tra lại các ô đã nhập.');
      return;
    }
    setFormError(null);
    const asked = new AbortController();
    question.current = asked;
    const answer = await drafting.performAction(
      () => proposeN8nFlow(connection.id, parsed.data, asked.signal),
      () => null,
    );
    if (answer !== undefined && !asked.signal.aborted) {
      // Not earlier: a failed question must not bring the create button back.
      creating.clearOutcome();
      setProposal(answer);
      setCreated(null);
      setSavedNodeName(null);
      setFeedback('');
    }
  };

  const createFlow = async (draft: N8nFlowProposal['draft']) => {
    const flow = await creating.performAction(
      () => createN8nFlow(connection.id, draft),
      () => null,
    );
    if (flow !== undefined) setCreated(flow);
  };

  // Creating again could leave two flows: the user looks at n8n first.
  const isCreationUncertain =
    creating.outcome?.tone === 'error' &&
    creating.outcome.error instanceof ApiRequestError &&
    creating.outcome.error.code === 'N8N_CREATE_UNCERTAIN';

  return (
    <InlinePanel title="AI gợi ý luồng n8n" emphasised>
      <form className={styles.stack} onSubmit={(event) => void askForFlow(event, null)} noValidate>
        <label className={controlStyles.field}>
          Việc cần tự động hoá, từ lúc bắt đầu đến kết quả cuối
          <textarea
            value={goal}
            rows={4}
            maxLength={N8N_GOAL_MAX_LENGTH}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="8 giờ sáng mỗi ngày đọc tin mới từ RSS, bỏ tin đã gửi, rồi gửi vào nhóm Telegram"
            className={`${controlStyles.fieldInput} ${styles.textArea}`}
          />
        </label>
        <EngineFields choice={engine} onChange={setEngine} />
        <p className={styles.muted}>
          AI chỉ viết bản nháp (tốn một hoặc hai lượt), chưa tạo gì trên n8n.
        </p>
        <div className={controlStyles.buttonRow}>
          <button
            type="submit"
            className={
              proposal === null ? controlStyles.primaryButton : controlStyles.secondaryButton
            }
            disabled={isPending}
          >
            {proposal === null ? 'Gợi ý' : 'Gợi ý lại từ đầu'}
          </button>
          <button type="button" className={controlStyles.secondaryButton} onClick={onClose}>
            Đóng
          </button>
        </div>
      </form>
      {drafting.isPending && (
        <p role="status" className={styles.muted}>
          AI đang dựng luồng (có thể mất vài phút)…
        </p>
      )}
      {formError !== null && (
        <span role="alert" className={controlStyles.fieldError}>
          {formError}
        </span>
      )}
      <StatusNotice outcome={drafting.outcome} />

      {proposal !== null && (
        <div className={styles.stack}>
          <DraftSteps proposal={proposal} />
          {proposal.newSteps.map(({ nodeName, step }) =>
            savedNodeName === nodeName ? (
              <N8nStepForm
                key={nodeName}
                editedStep={null}
                suggestion={step}
                onClose={() => setSavedNodeName(null)}
                onSaved={({ id }) => setProposal(putSavedStep(proposal, nodeName, id))}
              />
            ) : (
              <div key={nodeName} className={styles.header}>
                <p className={styles.muted}>
                  Bước việc mới “{step.name}”: chọn ai làm rồi lưu, để luồng dùng được.
                </p>
                <button
                  type="button"
                  className={controlStyles.secondaryButton}
                  onClick={() => setSavedNodeName(nodeName)}
                >
                  Lưu bước này…
                </button>
              </div>
            ),
          )}
          {created === null ? (
            <>
              <form
                className={styles.stack}
                onSubmit={(event) => void askForFlow(event, proposal)}
                noValidate
              >
                <label className={controlStyles.field}>
                  Sửa bằng lời
                  <textarea
                    value={feedback}
                    rows={2}
                    maxLength={N8N_FEEDBACK_MAX_LENGTH}
                    onChange={(event) => setFeedback(event.target.value)}
                    placeholder="Đổi sang 7 giờ, chỉ gửi 5 tin"
                    className={`${controlStyles.fieldInput} ${styles.textArea}`}
                  />
                </label>
                <div className={controlStyles.buttonRow}>
                  <button
                    type="submit"
                    className={controlStyles.secondaryButton}
                    disabled={isPending || feedback.trim() === ''}
                  >
                    Sửa bản nháp
                  </button>
                  {!isCreationUncertain && (
                    <button
                      type="button"
                      className={controlStyles.primaryButton}
                      disabled={isPending || proposal.newSteps.length > 0}
                      onClick={() => void createFlow(proposal.draft)}
                    >
                      Tạo trên n8n
                    </button>
                  )}
                </div>
              </form>
              <div className={styles.reason}>
                <StatusNotice outcome={creating.outcome} />
              </div>
            </>
          ) : (
            <div role="status" className={styles.stack}>
              <p className={styles.muted}>
                Đã tạo “{proposal.draft.name}” trên n8n. Luồng đang tắt: mở n8n để điền chỗ còn
                thiếu{proposal.credentialsNeeded.length > 0 ? ' và gắn tài khoản' : ''}, rồi bật ở
                đây hoặc trong n8n.
                {proposal.draft.nodes.some(({ type }) => type === AITEAM_STEP_TYPE) &&
                  ' Luồng có bước giao cho aiteam: cho phép luồng giao việc ở danh sách dưới.'}
              </p>
              <div className={controlStyles.buttonRow}>
                <a
                  className={controlStyles.primaryButton}
                  href={created.editorUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Mở luồng trong n8n
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </InlinePanel>
  );
}

/** Everything the draft contains, as plain text: the user approves exactly this. */
function DraftSteps({ proposal }: { proposal: N8nFlowProposal }) {
  const { draft, nodesToReview, credentialsNeeded } = proposal;
  return (
    <>
      <h3 className={controlStyles.panelTitle}>{draft.name}</h3>
      <ol className={styles.steps} aria-label="Các bước của bản nháp">
        {draft.nodes.map(({ name, type, parameters }) => {
          const needsReview = nodesToReview.includes(name);
          const nextSteps = describeNextSteps(draft, name);
          return (
            <li key={name}>
              <details className={styles.step} open={needsReview}>
                <summary>
                  {name}
                  {nextSteps !== '' && ` → ${nextSteps}`}
                  {needsReview && <span className={styles.reviewBadge}>Cần xem kỹ</span>}
                </summary>
                <pre>{`${type}\n${JSON.stringify(parameters, null, 2)}`}</pre>
              </details>
            </li>
          );
        })}
      </ol>
      {credentialsNeeded.length > 0 && (
        <p className={styles.muted}>
          Tài khoản cần gắn trong n8n:{' '}
          {credentialsNeeded.map(({ nodeName, label }) => `${label} (${nodeName})`).join(', ')}
        </p>
      )}
    </>
  );
}
