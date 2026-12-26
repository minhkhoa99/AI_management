# AI Team (aiteam) — quy tắc cho mọi phiên làm việc

Nền tảng điều phối nhiều agent AI theo phòng ban, chạy hoàn toàn trên máy (localhost).
Tài liệu gốc: `docs/IMPLEMENTATION_PLAN.md` (kiến trúc, dữ liệu, lộ trình), `docs/UI_MAPPING.md`
(màn hình → API → use case), `docs/design/aiteam-ui.html` (giao diện mẫu). Đọc trước khi code.

## Stack (không thêm thư viện ngoài danh sách nếu chưa hỏi chủ dự án)

- Backend: NestJS + Fastify adapter. Frontend: Next.js `output: "export"` (HTML tĩnh, client components).
- SQLite qua `node:sqlite`, SQL viết tay trong repository, migration đánh số. Không ORM.
- `zod` (schema dùng chung trong `packages/contracts`), `pino` (log JSON), Vitest + SWC, esbuild.
  `nodemailer` chỉ để gửi email của lịch (bundle vào server).
- Styling: CSS thuần + CSS custom properties (token màu) + CSS Modules. Không Tailwind.
- Font: `next/font/google` (self-host lúc build): Space Grotesk (tiêu đề), Be Vietnam Pro (nội dung).
- Node: chỉ các bản LTS đã vá bảo mật mới nhất. Tối thiểu hiện tại: 22.23.4 / 24.22.1 / 26.12.1
  (bản vá 10/2026, CVE-2026-111497). Bảng tối thiểu nằm ở `bin/node-version-policy.mjs`; cập nhật khi
  Node ra bản vá bảo mật mới.
- Một tiến trình Node duy nhất, chỉ lắng nghe `127.0.0.1`. Cổng mặc định `7419`
  (`--port` > `AITEAM_PORT` > 7419; cổng bận thì tự thử cổng trống kế tiếp, in URL thật).

## Bảo mật phiên (bắt buộc giữ nguyên)

- `aiteam` mở `/?session=<token>` → server đổi token lấy cookie `aiteam_session`
  (`HttpOnly; SameSite=Strict; Path=/`) rồi redirect `303` về `/`. Không dùng header token.
- Mọi `/api/*` (REST và SSE) xác thực bằng cookie; chỉ `/api/health` mở.
- Mọi request: Host phải là `127.0.0.1:<port>` (không nhận `localhost`) và đường dẫn dạng `/...`
  (từ chối URL tuyệt đối `GET http://host/api/...`, router vẫn định tuyến được nó).
- `POST/PATCH/PUT/DELETE`: Origin phải là `http://127.0.0.1:<port>`.
- Cookie không phân biệt cổng: bản xem trước (server do agent viết) mở ở `localhost`, khác
  site với giao diện nên không nhận cookie. Không bao giờ đưa giao diện lên `localhost`.
- Mọi phản hồi có `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- Code ở `apps/server/src/shared/security/`. Không ghi token vào log, không lặp lại query string trong lỗi.

## Giá trị liệt kê

- Định nghĩa một lần trong `packages/contracts/src/enumerations.ts` (mảng `as const` + `z.enum`).
- SQL `CHECK` phải liệt kê đúng các giá trị đó; đổi danh sách = migration mới + sửa contracts cùng lúc.
  `enumerations.test.ts` chèn từng giá trị và so danh sách trong `CHECK` để bắt lệch.
- Ngoại lệ: vai trò (`agents.role`, `workflow_steps.owner_role`) là khoá trong `AGENT_ROLES` hoặc tên người dùng
  tự nhập, nên SQL không liệt kê. Luôn nhận qua `agentRoleSchema`/`stepOwnerSchema`, so bằng `isSameRole`, hiện
  bằng `describeRole`; không so `===` với vai khác ngoài khoá có sẵn, `user`, `department`.
- Migration đã phát hành không bao giờ sửa; thêm file mới (`NNN_ten.sql` hoặc `.ts`). Migration dựng
  lại bảng đặt `rebuildsTables: true` (runner tắt foreign keys quanh transaction, chạy
  `foreign_key_check` trước khi commit).

## Kiến trúc mỗi module (`apps/server/src/modules/<tên>/`)

```
domain/          entities/, value-objects/, repositories/ (interface)
application/     use-cases/, ports/ (interface ra ngoài)
infrastructure/  persistence/ (SQLite), adapters/ (CLI, HTTP, git)
presentation/    controllers/, dto/
```

- Phụ thuộc: `presentation → application → domain`; `infrastructure` hiện thực interface của domain/application.
- `domain` không import NestJS, `node:sqlite` hay SDK của LLM provider.
- Nest module chỉ nối dây (DI). Mỗi use case một class, một phương thức công khai tên rõ nghĩa
  (`DelegateTaskToSubordinateUseCase.delegateTask()`).
- Hạ tầng dùng chung: `apps/server/src/shared/{errors,observability,logging,database}`.

## 12 quy tắc

1. **Single Responsibility**: mỗi class/hàm một việc.
2. **DRY**: logic chung (vd. "ai là cấp dưới hợp lệ") nằm trong domain service, gọi lại mọi nơi.
3. **KISS**: cách đơn giản nhất chạy đúng.
4. **YAGNI**: không event sourcing, CQRS, microservice, base class chung khi chưa cần.
5. **SOLID**.
6. **Clean Architecture**: như khung module ở trên.
7. **Đặt tên rõ nghĩa** (xem mục Đặt tên).
8. **Xử lý lỗi rõ ràng**: dùng `AppError` và lớp con (`code`, `retryable`, `cause`); không `catch`
   rỗng, không nuốt exception; phân biệt lỗi retry được (`EngineUnavailableError`, `RateLimitedError`).
9. **Dependency Injection** qua constructor; Nest module chỉ nối dây.
10. **Test cho business logic**; mỗi bug fix kèm regression test.
11. **Observability**: `traceId` (AsyncLocalStorage) + log JSON có cấu trúc xuyên suốt.
12. **Security by design**: validate mọi input bằng zod, không hardcode secret, không tin dữ liệu từ
    agent (đường dẫn, HTML, lệnh), không ghi token/secret vào log.

## Đặt tên

Cấm tên chung chung: `execute`, `run`, `handle`, `process`, `doWork`, `data`, `info`, `manager`,
`helper`, `util` (ESLint `id-denylist` chặn). Tên phải mô tả đúng việc: `startAgentSession`,
`cancelTaskExecution`, `recordTraceEvent`, `buildCompletionGoal`.

## Hiệu năng

Ít dependency, không ORM. Mục tiêu: RAM rảnh < 150 MB, khởi động < 2 giây, gói cài (`dist/`) < 15 MB.
Server được esbuild bundle thành một file; không cần `node_modules` khi chạy.

Ngân sách bundle web (gzip, mỗi route):

- Chunk framework Next/React (`rootMainFiles` của build manifest): không giới hạn tuyệt đối; mốc
  đo ở `scripts/web-bundle-baseline.json` (128,7 KB, Next 16.4.5), CI lỗi nếu tăng > 10%. Polyfill
  `noModule` không tính (trình duyệt hiện đại không tải). Đổi Next/React: `npm run check:bundle -- --update-baseline`.
- Code ứng dụng (mọi chunk khác, kể cả zod và contracts): ≤ 70 KB.
- Tổng tải lần đầu: ≤ 230 KB.
- Chưa dùng `zod/mini`. Web chỉ import schema mình thật sự dùng.
- Đo và kiểm tra: `npm run check:bundle` (sau `npm run build`), có trong CI.

## Chính sách lỗi (bắt buộc)

- **Theo phiên:** mọi phiên agent chạy trong `AgentSessionSupervisor`
  (`apps/server/src/shared/runtime/`). Mọi promise/stream/listener của phiên phải được `await` hoặc dẫn
  lỗi về supervisor; lỗi thành task `failed` (hoặc thử lại nếu `retryable`), không lan ra tiến trình.
  ESLint `@typescript-eslint/no-floating-promises` và `no-misused-promises` ở mức error; muốn bỏ qua
  một promise phải viết `void` có chủ ý và promise đó không được reject.
- **Cấp tiến trình** (`unhandledRejection`, `uncaughtException`): log `fatal` kèm stack và `traceId`,
  ghi `~/.aiteam/logs/crash-<timestamp>.json`, huỷ mọi phiên và lưu mốc (tối đa 5 giây), flush log,
  `exit(1)`, in hướng dẫn chạy lại `aiteam`. Không ghi log rồi chạy tiếp. Không thêm tiến trình giám sát.
- **Khi khởi động:** kill tiến trình CLI còn sống của lần chạy trước chỉ khi PID, tên (claude/codex/agy)
  và thời điểm bắt đầu đều khớp bản ghi; task `running` → `queued` (giữ `session_ref`),
  `cancelling` → `cancelled`.

## Đổi cấu hình agent khi đang chạy task

Quy tắc chốt; Giai đoạn 2 làm sự kiện và hàm `reducesPermissions`, Giai đoạn 3 làm phần còn lại.

- Lưu cấu hình mới, phát `AgentConfigurationChanged { agentId, changes, reducesPermissions }`.
- Phiên đang chạy dùng `engine_snapshot` chụp lúc bắt đầu; thay đổi áp dụng từ phiên kế tiếp.
- Đổi provider/connection: bỏ `session_ref`, phiên mới có bản tóm tắt bàn giao. Chỉ đổi model cùng
  provider: giữ `session_ref`.
- Giảm quyền (`edit_workspace` → `read_only`, tắt `network_access`, tắt agent): huỷ lượt hiện tại ngay
  (vẫn lưu mốc), chạy lại với quyền mới.
- Cột `tasks.engine_snapshot_json` thêm bằng migration của Giai đoạn 3, không thêm sớm.

## Engine (Giai đoạn 2)

- Engine hiện thực `AgentEnginePort` (orchestration); module providers đăng ký theo provider.
- Claude Code: `claude -p --output-format stream-json --verbose --setting-sources ""
--settings {"disableAllHooks":true} --strict-mcp-config`. Không nạp file settings nào: settings người
  dùng có hook/plugin/MCP cá nhân, còn `.claude/` trong worktree do agent ghi (hook, `apiKeyHelper`
  chạy lệnh với quyền người dùng, kể cả trong phiên duyệt chỉ đọc). CLAUDE.md của dự án do nền tảng
  đọc (file thường, có giới hạn) và đặt đầu prompt. Codex: `codex exec --json --ignore-user-config`
  gọi thẳng CLI (không dùng `@openai/codex-sdk`).
- Antigravity: `agy --input-format stream-json --output-format stream-json --disable-slash-commands
--settings <JSON> [--model <tên>] [--conversation <id>]`; prompt là một sự kiện NDJSON trên stdin
  (không `-p`, `--mode`, sandbox). Quyền đi qua `--settings` (allow/deny); luật lệnh có dạng
  `command(regex:(?is).*…[[:space:]]+….*)`: khớp cả lệnh, `.` qua được xuống dòng (lệnh nhiều dòng
  không lọt), không phân biệt hoa thường, không chứa dấu `\` (agy giải mã chuỗi luật hai lần); tiền
  tố chỉ gồm chữ, số, khoảng trắng và `-`. `denied_actions` mà câu trả lời rỗng = task `failed`
  (`ENGINE_PERMISSION_DENIED`); backend quá tải hoặc luồng đứt = `ENGINE_UNAVAILABLE` (retry được).
  agy vẫn nạp hook/MCP/plugin cá nhân từ `~/.gemini/config` (chấp nhận) và tự đọc
  `GEMINI.md`/`AGENTS.md` trong worktree (chỉ là văn bản, chấp nhận). CLAUDE.md của dự án do nền
  tảng đặt đầu prompt (Codex thì không). Đăng nhập dùng chung với Antigravity IDE (kho khoá của hệ
  điều hành), nền tảng không giữ token; trạng thái suy ra từ `agy models`.
- Skill của phòng (module skills): file ở `~/.aiteam/data/skills/<id>/`, mỗi lượt chép đúng skill được
  gán vào `.aiteam-skills/` (dựng lại, loại khỏi git). ZIP đọc bằng `zip-archive.ts` (không thêm thư
  viện, chặn zip slip/zip bomb/symlink); GitHub chỉ tải từ host của GitHub, không gửi token.
- Thư mục do engine tự quản: `.agents`, `.agent`, `_agents`, `_agent`, `.gemini` (cả thư mục, ở thư
  mục làm việc và mọi thư mục cha tới gốc worktree) bị xoá trước mỗi lượt Antigravity. "Đã commit"
  = được theo dõi trong git index của worktree task (kiểm từ thư mục làm việc lên gốc worktree,
  không phân biệt hoa thường): khi đó engine từ chối chạy (`ENGINE_WORKSPACE_UNSUPPORTED`) và không
  xoá gì. Lượt chạy ngoài task (`workspaceRoot` null, chạy thử engine) chỉ dọn thư mục làm việc,
  không kiểm tra theo dõi. Mọi engine: checkpoint không thêm file, thư mục hay link mới mang các
  tên đó (pathspec loại trừ khi `git add`); file dự án đã theo dõi vẫn được checkpoint. Phần bị bỏ
  lại được ghi một dòng trên timeline task (`listUncommittedEngineManagedPaths`).
- git trên worktree luôn chạy với `core.fsmonitor=false`, hook trỏ về null device,
  `commit.gpgsign=false`, diff `--no-ext-diff`. Không mở thứ không phải file thường trong worktree.
- Chọn model cho agent: danh sách lấy từ chính CLI đang cài, 0 token, không shell, chạy ở
  `<data>/quota-probe/`. Claude: `claude -p --input-format stream-json --output-format stream-json
--verbose` + các cờ cô lập như trên, gửi `control_request` `initialize`, đọc `models` của
  `control_response` (tên ngắn kèm model thật xếp trước, bản cố định sau, bỏ `default`; không đọc
  `account`); lỗi thì dùng tên ngắn ở `providers/domain/claude-code-models.ts`. Codex: `codex app-server`
  `model/list` (`includeHidden:false`). Antigravity: `agy models` (tab-separated). Parse bằng zod, lọc tên
  model an toàn, cache 60 s, `?refresh=1` (nút ↻) đọc lại, lỗi thì giữ danh sách cũ kèm `problem` (không
  bao giờ 500). Server chỉ trả model mà phiên bản CLI chạy được: CLI cũ thì thiếu model mới, nên
  `NpmCliUpdateChecker` so `<cli> --version` với `registry.npmjs.org/<gói>/latest` (chỉ gửi tên gói, nhớ
  24 giờ, từ chối redirect) và gợi ý lệnh cập nhật; aiteam không tự cập nhật CLI.
- Tìm CLI trên PATH như shell: thư mục theo thứ tự, thư mục đầu tiên có lệnh thắng (Windows: `.exe`
  rồi shim npm `.cmd` trong cùng thư mục).
- Spawn không qua shell; prompt đi qua stdin; huỷ = kill cả cây tiến trình. Model name không được bắt
  đầu bằng `-`.
  Ngoại lệ duy nhất: lệnh kiểm thử, lệnh chạy giao diện (xem trước) của task và lệnh gửi của hành động,
  do người dùng viết, chạy qua shell (không bao giờ là dữ liệu từ agent).
- Agent `edit_workspace` trên Claude Code được Bash/PowerShell trong worktree; luật chặn lệnh nguy
  hiểm và mạng vẫn áp dụng. Phiên duyệt của cấp trên luôn chỉ đọc.
- Quyền mỗi lần chạy do agent quyết (`access_level`, `network_access`); cài đặt engine là trần.
- Khoá Custom API mã hoá AES-256-GCM (`~/.aiteam/secret.key`), API chỉ trả 4 ký tự cuối; đổi host
  phải nhập lại khoá; fetch tới API từ chối redirect.
- Hạn mức engine (module providers, `EngineQuotaMonitor`): hỏi ba CLI, 0 token, không shell, timeout 20 s,
  chạy ở `<data>/quota-probe/` (không bao giờ worktree hay thư mục dự án): `claude -p "/usage"
--output-format json --setting-sources "" --settings {"disableAllHooks":true} --strict-mcp-config`
  (đọc dòng "Current session/week", giờ reset kèm múi giờ → UTC), `codex app-server` (JSON-RPC stdio:
  `initialize` → `initialized` → `account/rateLimits/read`, giữ stdin mở tới khi có câu trả lời `id:2`,
  rồi kill cây tiến trình; không khởi động MCP server hay tiến trình công cụ nào, trên Windows chỉ có
  `conhost.exe`), `agy -p "/usage" --output-format json` (dọn thư mục do
  engine quản lý trước mỗi lần). Đọc khi khởi động, mỗi 5 phút, sau lượt agent (cách nhau ≥ 30 s) và khi bấm
  ↻ (`POST /api/local-engines/quota/refresh`); kết quả qua `GET /api/local-engines/quota` và SSE
  `engine_quota.changed`. Lỗi đọc giữ số cũ kèm `lastSuccessAt`, không bao giờ 500. Quy tắc chờ
  (`QuotaWaitPlanner`): lượt worker hoặc lượt cấp trên duyệt gặp lỗi hạn mức mà bucket áp dụng cho model đó về
  0% → task `queued` kèm ghi chú "Chờ hạn mức", tự chạy lúc reset + 60 s (5 giờ và tuần cùng 0 → chờ reset
  muộn nhất; sau reset vẫn hết thì chờ tiếp, không tăng bộ đếm lỗi, không `failed`; bucket model khác hết thì
  không chờ; giờ reset đã qua hoặc xa hơn 8 ngày = không biết, giữ back-off cũ). Review chờ hạn mức giữ cờ
  `review_pending` (migration 014). Chờ được đánh thức sớm khi đổi engine/người nhận. Kết quả áp lên task
  đọc lại sau lần hỏi hạn mức (không ghi đè việc giao/sửa xảy ra trong lúc hỏi). Không bao giờ log stdout
  thô hay `accountId`.
- Định dạng JSONL của CLI có contract test trên bản ghi thật đã làm sạch
  (`scripts/record-engine-streams.mjs`); CLI đổi định dạng thì ghi lại và chỉ sửa translator.

## Lịch tự động (module automation)

Thiết kế: `docs/superpowers/specs/2026-12-24-automation-design.md`.

- Mỗi lần đến giờ tạo một task thường qua `CreateTaskUseCase`; task, lần chạy và mốc kế tiếp ghi trong một
  transaction. Chạy trong vòng lặp của `TaskSchedulerLoop` (`addPassPreparation`), sau bước khôi phục.
- Lỡ nhiều mốc chỉ chạy bù một lần; lần trước chưa kết thúc thì lần mới đợi (giữ `next_due_at`).
- `tasks.review_policy`: `final_review` = xong việc phải chờ người dùng duyệt; `unattended` = không hỏi ai,
  việc nhạy cảm bị từ chối (lần hai trong cùng bước thì `failed`), không bao giờ tự đồng ý.
- Giữ worktree của 20 lần chạy gần nhất mỗi lịch; lần cũ hơn gỡ worktree, giữ task và nhánh.

### Gửi kết quả (hành động)

- Agent chỉ ghi `.aiteam-outbox/items.json`; nền tảng gửi theo hành động người dùng cấu hình (HTTP, SMTP,
  lệnh). Agent không thấy bí mật, máy chủ hay lệnh. Orchestration chỉ biết việc này qua cổng `TaskOutbox`.
- Nội dung chụp lại khi bước làm ra kết quả xong (`deliveries`, file chép ra thư mục dữ liệu); đó là thứ
  được xem, duyệt và gửi. Bí mật chỉ được thay vào lúc gửi, và bị che trong `detail`.
- Chống trùng: unique index một phần trên (hành động, khoá). `sending` ghi xuống đĩa trước khi gọi mạng;
  không chắc đã gửi = `unknown`, chỉ người dùng xử lý. Không bao giờ tự gửi lại `unknown`; `trial` không
  bao giờ gửi. Nháp của task `failed` được giữ để "Chạy lại" dùng tiếp.
- YouTube (`docs/superpowers/specs/2026-12-24-youtube-action-design.md`): Google chuyển về một cổng tạm
  ở `127.0.0.1` (state + PKCE, 5 phút, một lần), không về `/api`. Refresh token không bao giờ ra API. Trước
  khối cuối thì lỗi nào cũng chắc chắn chưa có video; sau đó không xác nhận được thì `unknown`.
- Lệnh gửi do người dùng viết nên chạy qua shell; dữ liệu agent chỉ đi qua stdin.
- Log chỉ có id, trạng thái, mã lỗi: không nội dung, người nhận, phản hồi.

### Dựng video

- Skill mẫu "Dựng video" (`apps/server/src/modules/skills/domain/video-skill/`): agent viết HTML từng cảnh,
  `render-video.skill.mjs` dựng mp4 bằng trình duyệt và ffmpeg có sẵn trên máy. Script được nhúng dạng chữ
  vào bundle, chỉ agent chạy nó trong worktree; server không chạy. Không thêm thư viện cho việc này.
- Giữ `--disable-gpu`: có GPU thì mỗi lần chụp mất 1 giây ở Chrome/Edge headless.

## Luồng n8n (module n8n)

Thiết kế: `docs/superpowers/specs/2026-12-26-n8n-flows-design.md` (đợt 1: kết nối, danh sách, bật/tắt, AI gợi ý; đợt 2:
bước việc).

- aiteam chỉ gọi ra REST API của n8n (máy này hoặc cloud); lưu URL và API key đã mã hoá, API chỉ trả 4 ký tự
  cuối, đổi máy chủ phải nhập lại key. Mọi lần gọi: từ chối redirect, 15 giây, tối đa 5 MB.
- URL trên máy dùng `localhost`, từ chối `127.0.0.1`/`[::1]`: cookie không phân biệt cổng nên n8n ở đó sẽ nhận
  cookie phiên. Key n8n sai không bao giờ trả 401 cho trình duyệt (401 = hết phiên aiteam).
- AI chỉ viết bản nháp bằng các node trong `domain/n8n-node-catalog.ts`; bản nháp được kiểm lại khi tạo. Luồng tạo
  ra luôn tắt, chỉ người dùng bật. Không tự gửi lại lệnh tạo (`N8N_CREATE_UNCERTAIN`).
- Log chỉ có id, trạng thái, mã lỗi. Thông báo lỗi có trích nội dung luồng thì đặt `hasPrivateMessage`.
- **Bước việc**: luồng giao việc bằng node Set (`aiteam`, `input`, `resumeUrl`) + node Wait; aiteam đọc các lần chạy
  đang chờ (mỗi 10 giây, chỉ luồng được phép), làm, rồi POST kết quả về `resumeUrl`. Dữ liệu từ n8n chỉ chọn được
  `stepId` và `input`; ai làm, quyền, cách duyệt do người dùng đặt trong aiteam.
- `resumeUrl` là bí mật: phải cùng origin với kết nối và nằm dưới `/webhook-waiting/`, mã hoá khi lưu, không ra API,
  log hay thông báo lỗi; POST không kèm API key. Trước mỗi lần gửi (kể cả gửi lại) kiểm lần chạy còn chờ đúng node,
  đúng lượt. `returning` ghi xuống đĩa trước khi gọi mạng.
- Bước AI độc lập chạy không công cụ. Chỉ engine chứng minh được không có công cụ (`canRunWithoutTools`: Claude Code
  `--tools ""`, Custom API) mới được "Tự động hoàn toàn"; Codex, Antigravity luôn chờ duyệt.
- Bước phòng ban là task thường; agent ghi `.aiteam-outbox/result.json`, nền tảng kiểm trước khi duyệt (sai thì trả lại
  tối đa 2 lần). `TaskOutboxGate` nhận nhiều `TaskOutbox`; orchestration không biết n8n.
- `packages/contracts/src/n8n-step-requests.ts` nằm riêng vì chuông duyệt nạp nó ở mọi trang (ngân sách bundle).
- Sửa danh mục node hoặc nâng n8n: `N8N_URL=… N8N_API_KEY=… node scripts/record-n8n-api.mjs [--check-catalog]`
  với một n8n tạm (script tạo rồi xoá luồng thử).

## Lệnh

```
npm run lint     # eslint + prettier --check + tsc typecheck
npm test         # vitest
npm run build    # dist/server (bundle) + dist/web (Next export)
npm run check:bundle   # ngân sách bundle web (sau build)
npm run measure  # khởi động < 2 s, RAM rảnh < 150 MB, gói < 15 MB (sau build)
node bin/aiteam.mjs [--port 7419] [--no-open]   # = lệnh aimanagement sau khi cài gói
node bin/aiteam.mjs doctor
npm pack         # gói minhkhoa-aimanagement-<version>.tgz (prepack: build + smoke + bundle)
```

Gói npm `@minhkhoa/aimanagement` (tên không scope bị npm chặn vì giống `ai-management`), lệnh `aimanagement`; tên nội bộ giữ `aiteam` (`~/.aiteam`, `AITEAM_*`, cookie).
Không thêm `dependencies` vào gói: server phải chạy từ bundle, không cần `node_modules`.

## Git

Conventional Commits, commit nhỏ. Mỗi giai đoạn làm trên nhánh `feat/...`, merge vào `master` qua PR.
Không push thẳng `master`. Chỗ nào kế hoạch chưa rõ hoặc muốn làm khác kế hoạch: hỏi trước.
