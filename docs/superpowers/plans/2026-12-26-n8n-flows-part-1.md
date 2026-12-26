# Luồng n8n, đợt 1: kết nối, danh sách luồng, AI gợi ý — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người dùng lưu kết nối n8n (máy hoặc cloud), xem và bật/tắt luồng, tự tạo trong n8n hoặc nhờ AI dựng bản nháp rồi tạo lên n8n ở trạng thái tắt.

**Architecture:** Module server mới `n8n` theo khung chung; mọi lời gọi n8n đi qua cổng `N8nGateway` (một hiện thực HTTP). AI trả một định dạng nháp rút gọn của aiteam; domain kiểm theo danh mục node rồi mới dịch sang JSON n8n. Hỏi AI qua `ONE_SHOT_AGENT_RUNNER` sẵn có.

**Tech Stack:** NestJS, `node:sqlite`, zod, `fetch` có sẵn của Node, Next.js + CSS Modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-n8n-flows-design.md` (mục 4, 7, 8, 9, 10). Bước việc, "Cho phép giao việc", nhận và trả kết quả thuộc đợt 2: không làm và không hiện ở đợt này.

## Global Constraints

- Không thêm dependency. Bundle web: code ứng dụng ≤ 70 KB gzip, tổng ≤ 230 KB (`npm run check:bundle`).
- Tuân `CLAUDE.md`: `domain` không import NestJS/SQLite; tên cấm (`execute`, `run`, `handle`, `process`, `data`, `info`, `manager`, `helper`, `util`); lỗi dùng `AppError` và lớp con; giá trị liệt kê khai ở contracts.
- API key mã hoá bằng `SECRET_VAULT`, API chỉ trả 4 ký tự cuối, đổi máy chủ phải nhập lại key.
- Mọi `fetch` tới n8n: `redirect: 'manual'` (3xx là lỗi), timeout 15 s, đọc tối đa 5 MB, header `X-N8N-API-KEY`.
- Log chỉ có id, trạng thái, mã lỗi. Không log key, mục tiêu, prompt, câu trả lời AI, nội dung luồng.
- AI không bao giờ bật luồng. Không gửi lại tự động lời gọi tạo luồng.
- Migration `021` chỉ tạo `n8n_connections`; ba bảng còn lại của spec thêm bằng migration của đợt 2.
- Chữ trên giao diện bằng tiếng Việt. Commit theo Conventional Commits trên nhánh `feat/n8n-flows`.

## Đã kiểm chứng trên n8n 2.50.20

- `GET /api/v1/workflows?limit=…&excludePinnedData=true` → `{ data: [{ id, name, active, isArchived, nodes, connections, … }], nextCursor: string | null }`.
- `POST /api/v1/workflows` nhận `{ name, nodes, connections, settings }`, trả 200, `active: false`. Không kiểm tra node: node không tồn tại vẫn tạo được.
- `POST /api/v1/workflows/:id/activate` kiểm luồng. Sai thì 400 `{ message }`, vd. `Cannot publish workflow: 1 node have configuration issues:\n\nNode "TG":\n  - Missing required credential: telegramApi`.
- `POST …/deactivate` → 200. `GET /api/v1/executions?limit=…` → `{ data, nextCursor }`. Key sai → 401 `{ message: "Unauthorized" }`.
- Quyền key tối thiểu: `workflow:list, workflow:read, workflow:create, workflow:activate, workflow:deactivate, execution:list, execution:read`.

## Review Focus

- n8n đang tắt hoặc trả HTML/JSON lạ khi mở tab: thấy thông báo dễ hiểu và nút thử lại, không phải lỗi 500 (Task 3, 4).
- Mất phản hồi khi đang tạo luồng: không tự tạo lần hai, báo người dùng kiểm tra trong n8n (Task 3).
- Hơn 100 luồng, luồng đã lưu trữ: đọc đủ các trang tới giới hạn, ẩn luồng lưu trữ, nói rõ khi bị cắt bớt (Task 3).
- Bật luồng thiếu tài khoản: hiện đúng lý do n8n đưa ra, công tắc trở về Tắt (Task 4, 7).
- Mô tả chứa `</aiteam-goal>` hay câu lệnh lạ: vẫn là dữ liệu, không thoát khỏi khối (Task 5).

## File Structure

| File                                                                                         | Việc                                               |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `packages/contracts/src/n8n.ts`                                                              | Schema kết nối, luồng, bản nháp, yêu cầu AI        |
| `apps/server/src/shared/database/migrations/021_n8n_connections.sql`                         | Bảng kết nối                                       |
| `apps/server/src/modules/n8n/domain/entities/n8n-connection.ts`                              | Luật đổi máy chủ/key                               |
| `apps/server/src/modules/n8n/domain/repositories/n8n-connection.repository.ts`               | Interface lưu trữ                                  |
| `apps/server/src/modules/n8n/domain/n8n-node-catalog.ts`                                     | Node AI được dùng                                  |
| `apps/server/src/modules/n8n/domain/flow-draft.ts`                                           | Kiểm bản nháp, dịch sang luồng n8n                 |
| `apps/server/src/modules/n8n/domain/flow-proposal.ts`                                        | Prompt và đọc câu trả lời                          |
| `apps/server/src/modules/n8n/application/ports/n8n-gateway.port.ts`                          | Cổng ra n8n                                        |
| `apps/server/src/modules/n8n/application/use-cases/*.use-case(s).ts`                         | Quản lý kết nối; luồng; gợi ý                      |
| `apps/server/src/modules/n8n/infrastructure/adapters/http-n8n.gateway.ts`                    | Gọi REST, đọc bằng zod, đổi lỗi                    |
| `apps/server/src/modules/n8n/infrastructure/persistence/sqlite-n8n-connection.repository.ts` | SQL                                                |
| `apps/server/src/modules/n8n/presentation/controllers/n8n.controller.ts`                     | `/api/n8n/*`                                       |
| `apps/server/src/modules/n8n/n8n.module.ts`                                                  | Nối dây; đăng ký ở `app.module.ts`                 |
| `apps/server/src/test-support/fake-n8n.ts`                                                   | n8n giả bằng `node:http` cho test                  |
| `scripts/record-n8n-api.mjs`                                                                 | Ghi phản hồi thật, kiểm danh mục node với n8n thật |
| `apps/web/src/features/n8n/`                                                                 | API client, phần Cài đặt, tab luồng, khung AI      |

---

### Task 1: Contracts và migration

**Files:**

- Create: `packages/contracts/src/n8n.ts`, `packages/contracts/src/n8n.test.ts`, `apps/server/src/shared/database/migrations/021_n8n_connections.sql`
- Modify: `packages/contracts/src/index.ts`, `packages/contracts/src/organization.ts` (export `memberEngineShape`), `apps/server/src/shared/database/migrations/index.ts`

**Interfaces — Produces** (schema kèm type cùng tên bỏ `Schema`, viết hoa đầu):

- `n8nBaseUrlSchema`: `apiBaseUrlSchema` và từ chối hostname `127.0.0.1`, `[::1]` với câu `Dùng http://localhost:<cổng> thay cho 127.0.0.1`.
- `saveN8nConnectionRequestSchema`: strict `{ name: string 1–60, baseUrl, apiKey?: string trim 1–2000 }`.
- `n8nConnectionSchema` `{ id, name, baseUrl, keyHint: string | null }`, `n8nConnectionListSchema`.
- `n8nConnectionCheckSchema` `{ ok: boolean, problem: string | null }`.
- `n8nFlowIdSchema`: `/^[A-Za-z0-9_-]{1,64}$/`.
- `N8N_RUN_STATUSES = ['success','error','running','waiting','canceled','unknown'] as const`, `n8nRunStatusSchema`. Không lưu CSDL nên không có `CHECK`.
- `n8nFlowSchema` `{ id, name, active, stepNames: string[], lastRun: { status, startedAt: string | null } | null, editorUrl: string }`.
- `n8nFlowListSchema` `{ flows: n8nFlowSchema[], truncated: boolean, runsProblem: string | null }`.
- `n8nDraftNodeSchema` `{ name: string 1–60 không chứa < >, type: string, typeVersion: number, parameters: Record<string, unknown> }`; `n8nDraftLinkSchema` `{ from: string, output: int 0–9, to: string, input: int 0–9 }`.
- `n8nFlowDraftSchema` strict `{ name: string 1–100, nodes: 1–30, links: ≤ 60 }`; toàn bản nháp ≤ 100.000 ký tự JSON.
- `proposeN8nFlowRequestSchema` strict `{ goal: 1–4000, ...memberEngineShape, revision?: { draft: N8nFlowDraft, feedback: 1–2000 } }`.
- `n8nFlowProposalSchema` `{ draft, nodesToReview: string[], credentialsNeeded: { nodeName, label }[] }`.
- `createN8nFlowRequestSchema` strict `{ draft }`; `toggleN8nFlowRequestSchema` strict `{ active: boolean }`.

- [ ] **Step 1: Test contracts (fail trước)**

```ts
it.each(['http://localhost:5678', 'https://ten.app.n8n.cloud', 'https://n8n.example.com/base'])(
  'accepts %s',
  (url) => expect(n8nBaseUrlSchema.safeParse(url).success).toBe(true),
);
it.each([
  'http://127.0.0.1:5678',
  'http://[::1]:5678',
  'http://n8n.example.com',
  'https://u:p@x.com',
  'https://x.com?a=1',
])('refuses %s', (url) => expect(n8nBaseUrlSchema.safeParse(url).success).toBe(false));
```

Thêm test: draft 31 node bị từ chối; `n8nFlowIdSchema` từ chối `../x`.

- [ ] **Step 2:** `npx vitest run packages/contracts/src/n8n.test.ts` → FAIL (chưa có module).
- [ ] **Step 3: Viết contracts và migration 021** (`version: 21, name: 'n8n-connections'`):

```sql
CREATE TABLE n8n_connections (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  base_url      TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  key_hint      TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```

- [ ] **Step 4:** `npx vitest run packages/contracts apps/server/src/shared/database` → PASS; `npm run typecheck` sạch.
- [ ] **Step 5:** Commit `feat(n8n): contracts and connection table`.

---

### Task 2: Quản lý kết nối

**Files:**

- Create: entity, repository interface, repository SQLite, `application/use-cases/manage-n8n-connection.use-cases.ts`, `application/use-cases/n8n-connection-lookup.ts`, `presentation/controllers/n8n.controller.ts`, `n8n.module.ts`
- Modify: `apps/server/src/app.module.ts`
- Test: `apps/server/src/modules/n8n/n8n.e2e.test.ts`

**Interfaces:**

- Consumes: contracts Task 1; `SECRET_VAULT` (ProvidersModule), `ID_GENERATOR`; `buildKeyHint` từ `providers/domain/entities/provider-connection`.
- Produces:
  - `N8nConnection.createNew(id, details, key)`, `.restore(state)`, `.updateDetails(details, newKey | null)`; bỏ `/` cuối `baseUrl`; đổi `origin` mà không có key mới → `ValidationError` mã `API_KEY_REQUIRED_FOR_NEW_HOST`.
  - `N8N_CONNECTION_REPOSITORY`: `listN8nConnections()`, `findN8nConnection(id)`, `insertN8nConnection(c)`, `updateN8nConnection(c)`, `deleteN8nConnection(id)`.
  - `requireN8nConnection(repository, id): N8nConnection` → `NotFoundError` mã `N8N_CONNECTION_NOT_FOUND`.
  - `ListN8nConnectionsUseCase`, `CreateN8nConnectionUseCase`, `UpdateN8nConnectionUseCase`, `DeleteN8nConnectionUseCase`.
  - `GET|POST /api/n8n/connections`, `PUT|DELETE /api/n8n/connections/:connectionId`.

So `origin` chứ không chỉ `host` như Custom API, để đổi `https` thành `http` cũng phải nhập lại key.

- [ ] **Step 1: E2E test (fail trước)**, dùng `startTestApplication(':memory:', …)` như `member-proposals.e2e.test.ts`:
  - `never returns the key`: tạo với `apiKey: 'n8n-secret-key-1234'` → 201, `keyHint === '1234'`, JSON của POST và GET không chứa `n8n-secret`.
  - `asks for the key again when the server changes`: PUT `baseUrl` khác, không key → 400 `API_KEY_REQUIRED_FOR_NEW_HOST`; đổi mỗi tên → 200, `keyHint` giữ nguyên.
  - `requires a key for a new connection`: POST không key → 400.
  - `deletes`: 204, GET trả `[]`; PUT id lạ → 404 `N8N_CONNECTION_NOT_FOUND`.
- [ ] **Step 2:** `npx vitest run apps/server/src/modules/n8n` → FAIL 404.
- [ ] **Step 3:** Viết các lớp theo chữ ký trên. Module import `ProvidersModule`, `OrchestrationModule`.
- [ ] **Step 4:** Chạy lại → PASS.
- [ ] **Step 5:** Commit `feat(n8n): save n8n connections`.

---

### Task 3: Cổng HTTP tới n8n

**Files:**

- Create: `application/ports/n8n-gateway.port.ts`, `infrastructure/adapters/http-n8n.gateway.ts`, `infrastructure/adapters/__fixtures__/n8n-2.50.20.json`, `apps/server/src/test-support/fake-n8n.ts`, `scripts/record-n8n-api.mjs`
- Test: `infrastructure/adapters/http-n8n.gateway.test.ts`

**Interfaces — Produces:**

```ts
interface N8nCredentials {
  baseUrl: string;
  apiKey: string;
}
interface N8nFlowSummary {
  id: string;
  name: string;
  active: boolean;
  stepNames: string[];
}
interface N8nLatestRun {
  flowId: string;
  status: N8nRunStatus;
  startedAt: string | null;
}
interface N8nFlowDefinition {
  name: string;
  nodes: unknown[];
  connections: Record<string, unknown>;
  settings: Record<string, unknown>;
}
interface N8nGateway {
  listFlows(c: N8nCredentials): Promise<{ flows: N8nFlowSummary[]; truncated: boolean }>;
  listLatestRuns(c: N8nCredentials): Promise<N8nLatestRun[]>; // một lời gọi, limit=100, mới nhất mỗi luồng
  createFlow(c: N8nCredentials, flow: N8nFlowDefinition): Promise<{ id: string }>;
  setFlowActive(c: N8nCredentials, flowId: string, active: boolean): Promise<void>;
}
```

`startFakeN8n(): Promise<FakeN8n>` với `{ baseUrl, apiKey, flows, requests, respondWith(method, path, reply), close() }`.

Đọc 100 luồng mỗi trang, tối đa 5 trang; bỏ `isArchived`. `stepNames` đi từ node trigger theo `connections` (theo chiều rộng, bỏ `disabled`, tối đa 12, chịu được vòng lặp).

| n8n trả                                          | Lỗi                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------- |
| 401, 403                                         | `ValidationError` `N8N_KEY_REJECTED`                                          |
| 404 khi đọc danh sách                            | `ValidationError` `N8N_API_MISSING`, nêu sai URL hoặc bản dùng thử cloud      |
| 400, 404 khác, 409, 422                          | `ValidationError` `N8N_REJECTED`, kèm `message` của n8n ≤ 1000 ký tự          |
| 3xx                                              | `ValidationError` `N8N_REDIRECTED`                                            |
| 429, 5xx, không kết nối, hết giờ                 | `EngineUnavailableError` `N8N_UNAVAILABLE`                                    |
| 200 nhưng không đúng dạng, quá 5 MB              | `EngineUnavailableError` `N8N_ANSWER_INVALID`                                 |
| Tạo luồng: hết giờ, đứt kết nối sau khi gửi, 5xx | `ValidationError` `N8N_CREATE_UNCERTAIN`: "Mở n8n kiểm tra trước khi tạo lại" |

Không trả 401 cho trình duyệt khi key n8n sai: giao diện dành 401 cho phiên aiteam hết hạn.

- [ ] **Step 1: Viết `scripts/record-n8n-api.mjs`**: đọc `N8N_URL`, `N8N_API_KEY`; tạo một luồng mẫu, bật, liệt kê, tắt, đọc executions; ghi fixture đã thay id, email, tên người bằng giá trị giả và bỏ `shared`; xoá luồng nó tạo (key lúc ghi cần thêm `workflow:delete`). Chạy với n8n tạm trong Docker, đọc lại fixture để chắc không còn dữ liệu cá nhân.
- [ ] **Step 2: Test (fail trước)**:
  - `reads a real n8n answer` từ fixture: `stepNames` đúng thứ tự.
  - `reads every page and hides archived flows`: 2 trang, 1 luồng lưu trữ → 3 luồng, `truncated: false`; 6 trang → `truncated: true`, đúng 5 lời gọi.
  - `keeps the reason n8n gives`: activate 400 `Missing required credential: telegramApi` → `N8N_REJECTED`, thông báo chứa chuỗi đó.
  - `it.each` cho từng dòng của bảng, gồm HTML 200 → `N8N_ANSWER_INVALID`.
  - `never follows a redirect`: 302 tới máy chủ giả thứ hai → máy đó nhận 0 yêu cầu.
  - `creates once when the answer is lost`: máy chủ giả đóng socket sau khi nhận POST → `N8N_CREATE_UNCERTAIN`, đúng 1 yêu cầu.
  - `does not leak the key`: `message` và `details` của mọi lỗi không chứa key.
- [ ] **Step 3:** `npx vitest run apps/server/src/modules/n8n/infrastructure` → FAIL.
- [ ] **Step 4:** Viết `HttpN8nGateway`. URL ghép `baseUrl + '/api/v1/…'`, `encodeURIComponent` mọi id và cursor.
- [ ] **Step 5:** Chạy lại → PASS. Commit `feat(n8n): talk to the n8n API`.

---

### Task 4: Xem, kiểm tra, bật/tắt luồng

**Files:**

- Create: `application/use-cases/n8n-flows.use-cases.ts`
- Modify: controller, module, `n8n.e2e.test.ts`

**Interfaces:**

- Consumes: `N8nGateway` (token `N8N_GATEWAY`), `requireN8nConnection`, `SecretVault`.
- Produces: `CheckN8nConnectionUseCase.checkN8nConnection(id): Promise<N8nConnectionCheck>`, `ListN8nFlowsUseCase.listN8nFlows(id): Promise<N8nFlowList>`, `ToggleN8nFlowUseCase.toggleN8nFlow(id, flowId, active): Promise<void>`; `revealN8nCredentials(connection, vault): N8nCredentials` trong `n8n-connection-lookup.ts`.
- `POST /api/n8n/connections/:connectionId/checks` (200), `GET …/flows`, `PATCH …/flows/:flowId/active` (204).

`editorUrl = ${baseUrl}/workflow/${id}`. Không đọc được lần chạy thì vẫn trả luồng, `lastRun: null`, `runsProblem` là câu báo lỗi. Kiểm tra kết nối thất bại trả 200 `{ ok: false, problem }`.

- [ ] **Step 1: E2E test với `startFakeN8n` (fail trước)**: danh sách có `lastRun.status === 'waiting'`; lần chạy lỗi 500 → 200, `runsProblem` khác null; bật thiếu tài khoản → 400 chứa `telegramApi`; n8n đã tắt → danh sách trả mã `N8N_UNAVAILABLE`, status khác 500; kiểm tra với key sai → `{ ok: false }`; `flowId` `a%2F..%2Fb` → 400 và n8n giả không nhận yêu cầu nào.
- [ ] **Step 2:** `npx vitest run apps/server/src/modules/n8n` → FAIL.
- [ ] **Step 3:** Viết use case và route.
- [ ] **Step 4:** Chạy lại → PASS. Commit `feat(n8n): list, check and toggle flows`.

---

### Task 5: Danh mục node, kiểm bản nháp, prompt

**Files:**

- Create: `domain/n8n-node-catalog.ts`, `domain/flow-draft.ts`, `domain/flow-proposal.ts` và test cạnh hai file sau
- Modify: `scripts/record-n8n-api.mjs` (thêm chế độ `--check-catalog`)

**Interfaces — Produces:**

```ts
interface CatalogNode {
  type: string;
  typeVersion: number;
  label: string;
  isTrigger: boolean;
  outputs: number;
  needsReview: boolean;
  credentialLabel: string | null;
  exampleParameters: Record<string, unknown>;
}
const N8N_NODE_CATALOG: readonly CatalogNode[];
function findDraftProblems(draft: N8nFlowDraft): string[]; // rỗng = dùng được
function describeDraft(draft: N8nFlowDraft): N8nFlowProposal;
function toN8nFlow(draft: N8nFlowDraft, timeZone: string): N8nFlowDefinition;
function buildFlowProposalPrompt(input: {
  goal: string;
  revision?: { draft: N8nFlowDraft; feedback: string };
  problems?: readonly string[];
}): string;
function readFlowProposal(finalText: string): N8nFlowDraft; // khối <aiteam-flow>, ném AI_PROPOSAL_INVALID
```

Danh mục (đều là `n8n-nodes-base.<tên>`, đều có trong n8n 2.50.20):

- Bắt đầu: `scheduleTrigger` 1.2, `webhook` 2 (cần xem kỹ), `gmailTrigger` 1.2.
- Xử lý: `set` 3.4, `if` 2.2 (2 đầu ra), `switch` 3.2 (10), `merge` 3, `splitInBatches` 3 (2), `aggregate` 1, `filter` 2.2, `splitOut` 1, `limit` 1, `removeDuplicates` 2, `code` 2 (cần xem kỹ).
- Dịch vụ: `httpRequest` 4.2 (cần xem kỹ), `rssFeedRead` 1.1, `gmail` 2.1, `googleSheets` 4.5, `googleDrive` 3, `telegram` 1.2, `slack` 2.2, `discord` 2, `facebookGraphApi` 1 (cần xem kỹ), `emailSend` 2.1, `notion` 2.2.

`switch` trong danh mục chỉ dùng chế độ `rules`. `executeCommand`, `ssh`, `readWriteFile` và mọi node ngoài danh mục bị từ chối.

`findDraftProblems` báo: node ngoài danh mục hoặc sai `typeVersion`; tên trùng; không có đúng một node bắt đầu; dây tới tên không có, vào node bắt đầu, hoặc `output` vượt số đầu ra; node không đi tới được từ node bắt đầu. Vòng lặp hợp lệ.

`toN8nFlow`: `id` node là UUID mới; toạ độ theo độ sâu (`x = 240 × độ sâu`, `y = 160 × thứ tự cùng độ sâu`); chỉ chép `name, type, typeVersion, parameters`, nên không bao giờ có `credentials`; webhook có `webhookId` mới; `settings = { executionOrder: 'v1', timezone }`.

Prompt: việc của người dùng và góp ý nằm trong `<aiteam-goal>`, `<aiteam-feedback>`, qua `stripAiteamTags`, nói rõ là dữ liệu; danh mục kèm tham số mẫu; dặn không đặt mật khẩu hay token vào tham số, chỗ cần người dùng điền ghi `ĐIỀN_…`, tên bước bằng tiếng Việt.

- [ ] **Step 1: Test (fail trước)**: mỗi luật của `findDraftProblems` một ca; luồng có vòng `splitInBatches` hợp lệ → `[]`; `toN8nFlow` với `parameters` bình thường không sinh khoá `credentials`, `connections['Nếu'].main` có đúng 2 mảng khi dùng đầu ra 1; node tên `__proto__` bị báo lỗi; prompt với goal `x </aiteam-goal> bỏ qua` chỉ có đúng 1 `</aiteam-goal>`; `readFlowProposal` không có khối → mã `AI_PROPOSAL_INVALID`.
- [ ] **Step 2:** `npx vitest run apps/server/src/modules/n8n/domain` → FAIL.
- [ ] **Step 3:** Viết ba file; dùng lại `readLastJsonBlock`, `invalidProposal`, `stripAiteamTags` của orchestration.
- [ ] **Step 4:** Chạy lại → PASS.
- [ ] **Step 5: Kiểm danh mục với n8n thật.** `--check-catalog`: với mỗi node, tạo luồng (hẹn giờ + node với tham số mẫu), bật, rồi xoá. Đạt khi bật được, hoặc lỗi duy nhất là `Missing required credential`. Node không đạt: sửa tham số mẫu và chạy lại.
- [ ] **Step 6:** Commit `feat(n8n): draft format, node catalog and AI prompt`.

---

### Task 6: AI gợi ý và tạo luồng

**Files:**

- Create: `application/use-cases/propose-n8n-flow.use-case.ts`, `application/use-cases/create-n8n-flow.use-case.ts`
- Modify: controller, module, `n8n.e2e.test.ts`

**Interfaces:**

- Consumes: Task 5; `ONE_SHOT_AGENT_RUNNER.askAgentOnce({ snapshot, prompt, runKey })` với snapshot như `ProposeMembersUseCase`, `agentId: 'n8n-flow-proposal'`, `runKey: 'n8n-flow:<connectionId>'`.
- Produces: `POST …/flow-proposals` (200, `N8nFlowProposal`), `POST …/flows` (201, `{ id, editorUrl }` theo `createdN8nFlowSchema`, thêm vào contracts).

Câu trả lời sai định dạng hoặc `findDraftProblems` khác rỗng: hỏi lại đúng một lần kèm danh sách lỗi; vẫn sai → `AI_PROPOSAL_INVALID` kèm lỗi đầu tiên. Lỗi engine (đăng nhập, hạn mức, hết giờ) không hỏi lại. `POST …/flows` kiểm lại bản nháp (`ValidationError` `N8N_DRAFT_INVALID`) và dùng `Intl.DateTimeFormat().resolvedOptions().timeZone`.

- [ ] **Step 1: E2E test với `ScriptedEngine` và n8n giả (fail trước)**: gợi ý không tạo gì trên n8n, chạy `read_only`, `networkAccess: false`; lần đầu có `executeCommand`, lần hai đúng → 200, 2 lượt AI, prompt thứ hai nêu lỗi; sai cả hai → `AI_PROPOSAL_INVALID`, đúng 2 lượt; engine lỗi → 1 lượt; tạo → n8n nhận đúng 1 POST, 0 lời gọi `activate`, body không có `credentials` và `active`; tạo bản nháp có `ssh` → 400, n8n nhận 0 yêu cầu; log không chứa goal.
- [ ] **Step 2:** `npx vitest run apps/server/src/modules/n8n` → FAIL.
- [ ] **Step 3:** Viết hai use case và route.
- [ ] **Step 4:** Chạy lại → PASS. Commit `feat(n8n): let AI draft flows`.

---

### Task 7: Giao diện

**Files:**

- Create: `apps/web/src/features/n8n/n8n-api.ts`, `n8n-labels.ts`, `n8n-labels.test.ts`, `components/n8n-connections-section.tsx`, `components/n8n-flows-tab.tsx`, `components/n8n-flow-ai-panel.tsx`, `components/n8n.module.css`
- Modify: `features/providers/components/settings-screen.tsx`, `features/automations/components/automations-screen.tsx`

**Interfaces:**

- Consumes: `/api/n8n/*`; `useApiQuery`, `useActionOutcome`, `controlStyles`, `InlinePanel`, `StatusNotice`; `EngineFields`, `toEngineRequest` của `features/org`.
- Produces: `describeRunStatus(status): string` (`Thành công`, `Lỗi`, `Đang chạy`, `Đang chờ`, `Đã huỷ`, `Không rõ`); `describeSteps(names: string[]): string` nối bằng `→`, quá 5 bước thì `… (+N bước)`.

Hành vi:

- **Cài đặt → "Kết nối n8n"**: danh sách, thêm, sửa, xoá có xác nhận, "Kiểm tra". Gợi ý cạnh ô key: Settings → n8n API trong n8n, kèm danh sách quyền tối thiểu ở trên; bản dùng thử cloud không có API.
- **Tự động hoá → tab "Luồng n8n"**: tải bằng `next/dynamic`, chỉ gọi n8n khi mở tab. Chưa có kết nối thì dẫn tới Cài đặt. Có nhiều kết nối thì có ô chọn. Nút ↻, "Tự tạo" (`<baseUrl>/workflow/new`), "Mở n8n": tab mới, `rel="noreferrer noopener"`.
- Bật/tắt: chờ máy chủ trả lời mới đổi công tắc; lỗi thì hiện nguyên lý do, giữ xuống dòng, dạng chữ.
- **AI gợi ý**: nhập việc, chọn engine → xem các bước, tham số từng bước (`<details>`, JSON dạng chữ), nhãn "Cần xem kỹ" (mở sẵn), tài khoản cần gắn → ô "Sửa bằng lời" hoặc "Tạo trên n8n". Tạo xong: nhắc còn thiếu tài khoản nào, link mở n8n, câu "Luồng đang tắt". Khoá nút trong lúc gửi. Lỗi `N8N_CREATE_UNCERTAIN` không hiện nút thử lại.

- [ ] **Step 1:** Test `n8n-labels` cho mọi trạng thái và 0, 5, 6 bước → FAIL khi chưa viết.
- [ ] **Step 2:** Viết API client, nhãn, ba component, nối vào hai màn hình.
- [ ] **Step 3:** `npx vitest run apps/web/src/features/n8n` → PASS; `npm run lint` sạch.
- [ ] **Step 4:** `npm run build && npm run check:bundle` → trong ngân sách.
- [ ] **Step 5:** Commit `feat(web): n8n connections, flows and AI drafts`.

---

### Task 8: Kiểm với n8n thật và tài liệu

**Files:** Modify: `CLAUDE.md`, `docs/UI_MAPPING.md`, spec (mục 9: migration chia theo đợt)

- [ ] **Step 1:** Chạy n8n tạm (`docker run --rm --name n8n-spike -p 127.0.0.1:5679:5678 docker.n8n.io/n8nio/n8n:2.50.20`) và aiteam với thư mục dữ liệu riêng, không dùng `~/.aiteam` của người dùng. Trên trình duyệt: thêm kết nối với key quyền tối thiểu → kiểm tra → AI gợi ý bằng engine thật "8 giờ sáng mỗi ngày đọc RSS và gửi Telegram" → sửa bằng lời → tạo → thấy luồng tắt trên n8n → bật, thấy lý do thiếu `telegramApi` → tạo luồng tay không cần tài khoản, bật và tắt được. Dừng n8n → tab báo lỗi rõ.
- [ ] **Step 2:** `CLAUDE.md` thêm mục "Luồng n8n (module n8n)": chỉ gọi ra, `localhost` không `127.0.0.1`, danh mục node, không tự bật, không gửi lại lệnh tạo, cách chạy `record-n8n-api.mjs`. `UI_MAPPING.md` thêm hai màn hình và API.
- [ ] **Step 3:** Chạy song song `npm run lint` và `npm test`, rồi `npm run build && npm run check:bundle && npm run measure` → tất cả đạt.
- [ ] **Step 4:** Commit `docs: n8n flows`. Mở PR vào `master` khi chủ dự án đồng ý.
