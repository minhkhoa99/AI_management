# Lịch định kỳ (tự động hoá, phần 1) — kế hoạch

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đặt lịch để nền tảng tự tạo task đúng giờ, chạy bù một lần khi lỡ giờ, có duyệt cuối hoặc chạy tự động, xem agent làm trực tiếp.

**Architecture:** Module mới `automation` giữ lịch và lần chạy, tạo task qua `CreateTaskUseCase`. Orchestration thêm chính sách duyệt trên task và cho module khác gắn một bước chuẩn bị vào vòng lặp có sẵn; không import `automation`.

**Tech Stack:** NestJS, node:sqlite, zod, Next.js, Vitest. Không thêm thư viện.

**Spec:** `docs/superpowers/specs/2026-12-24-automation-design.md` mục 4, 7, 8, 9.

## Global Constraints

- Mỗi giờ: N từ 1 đến 24. Giờ `HH:mm` theo giờ máy, mốc lưu UTC.
- Trễ hơn 5 phút = "Chạy bù". Lỡ nhiều mốc chỉ bù một lần. Không tạo được task: thử lại mỗi 60 giây.
- Giữ worktree của 20 lần chạy gần nhất mỗi lịch.
- Quy tắc CLAUDE.md: zod mọi input, không tên chung chung, migration mới, chuỗi giao diện tiếng Việt.
- Ngân sách web: code ứng dụng ≤ 70 KB gzip mỗi route.

## Review Focus

- Đồng hồ sang giờ mùa hè/đông: lịch hằng ngày vẫn đúng HH:mm → test Task 1.
- Bấm "Chạy ngay" trong lúc vòng lặp cũng tạo task: chỉ một lần chạy → kiểm tra lại trong transaction, test Task 4.
- Sửa hoặc tắt lịch đúng lúc đến hạn: không chạy theo cấu hình cũ → test Task 4.
- Quy trình hoặc agent trong mẫu đã bị xoá: lịch hiện lý do, app không lỗi → test Task 4.
- Xoá task của lần chạy cũ: lịch vẫn chạy tiếp, lịch sử ghi "task đã xoá" → test Task 4.

---

### Task 1: Hợp đồng dữ liệu và phép tính mốc

**Files:** Create `packages/contracts/src/automation.ts`, `apps/server/src/modules/automation/domain/schedule-timing.ts` + `.test.ts`. Modify `packages/contracts/src/{enumerations,index,tracing}.ts`.

**Produces:**

- `TASK_REVIEW_POLICIES = ['final_review', 'unattended']`, `SCHEDULE_RUN_TRIGGERS = ['scheduled', 'catch_up', 'manual']`, `APPROVAL_KINDS` thêm `'final_review'`, `LIVE_UPDATE_TYPES` thêm `'schedule.changed'`.
- `scheduleTimingSchema`: `{kind:'every_hours', everyHours, startTime} | {kind:'daily', time} | {kind:'weekly', weekdays, time}` (0 = Chủ nhật).
- `saveScheduleRequestSchema {timing, reviewPolicy, outputStepId, task}`, `scheduleSchema`, `toggleScheduleRequestSchema`.
- `computeAnchor(timing, now): Date`, `computeNextDue(timing, anchor, after): Date`, `computeLatestDue(timing, anchor, now): Date`.

- [ ] Test: hằng ngày qua nửa đêm; hằng tuần chọn đúng thứ; mỗi 5 giờ giữ lưới qua ngày; `computeLatestDue` sau 3 ngày lỡ trả mốc gần nhất; múi giờ `America/New_York` ngày đổi giờ vẫn 08:00.
- [ ] Chạy test (đỏ) → viết hàm → chạy test (xanh) → commit.

### Task 2: Migration 017

**Files:** Create `migrations/017_schedules.sql`, `017-schedules.test.ts`. Modify `migrations/index.ts`, `enumerations.test.ts`, `scripts/smoke-test-dist.mjs`.

**Produces:** bảng `schedules`, `schedule_runs` (duy nhất `(schedule_id, due_at)` khi không phải `manual`; `task_id` `ON DELETE SET NULL`); `approvals` dựng lại có `final_review`; `tasks.review_policy`, `tasks.output_step_id`, `tasks.sensitive_declined`.

- [ ] Test: approval cũ còn nguyên sau migration; xoá task giữ lần chạy; mốc trùng bị từ chối; giá trị enum khớp contracts.
- [ ] Đỏ → viết → xanh → commit.

### Task 3: Duyệt cuối và chạy không người duyệt (orchestration)

**Files:** Modify `domain/entities/task.ts`, `domain/step-prompt.ts`, `sqlite-task.repository.ts`, `task-progression.ts`, `finish-task-turn.use-case.ts`, `decide-approval.use-case.ts`, `create-task.use-case.ts`, `task-scheduler.loop.ts`, `orchestration.module.ts`. Create `domain/output-step.ts`, `application/use-cases/release-task-workspace.use-case.ts`.

**Produces:**

- `createTask(request, origin?: TaskOrigin)`; `TaskOrigin {reviewPolicy, outputStepId, recordTaskInTransaction(taskId): void}`.
- `chooseOutputStep(steps, outputStepId): WorkflowStepState | undefined`.
- `TaskProgression.returnForRework(task, feedback, lesson)`.
- `TaskSchedulerLoop.addPassPreparation(prepare: () => Promise<void>)`.
- `ReleaseTaskWorkspaceUseCase.releaseTaskWorkspace(taskId): Promise<void>`.

- [ ] Test đơn vị: `final_review` tạo yêu cầu duyệt thay vì `succeed`; bước cuối `user_approval` không hỏi lần hai; `chooseOutputStep` bỏ qua QC; task con thừa hưởng `unattended`, không thừa hưởng `final_review`.
- [ ] Đỏ → viết → xanh → commit.

### Task 4: Module automation

**Files:** Create `apps/server/src/modules/automation/` theo khung chung + `schedules.e2e.test.ts`. Modify `app.module.ts`, xoá phòng ban (`DEPARTMENT_HAS_SCHEDULES`).

**API:** `GET|POST /api/schedules`, `PUT|DELETE /api/schedules/:id`, `PATCH /api/schedules/:id/enabled`, `POST /api/schedules/:id/runs`.

- [ ] E2E: đến giờ tạo task và đặt mốc kế; lỡ nhiều ngày chỉ một lần `catch_up`; lần trước chưa xong thì đợi; duyệt cuối; từ chối rồi làm lại; tự động từ chối việc nhạy cảm, lần hai `failed`; năm dòng Review Focus; lần chạy thứ 21 gỡ worktree cũ, giữ nhánh.
- [ ] Đỏ → viết → xanh → commit.

### Task 5: Giao diện

**Files:** Create `apps/web/src/app/automations/page.tsx`, `apps/web/src/features/automations/`. Modify `navigation-items.ts`, `approval-actions.tsx`, `docs/UI_MAPPING.md`, `CLAUDE.md`.

- [ ] Danh sách lịch, form, bật/tắt, "Chạy ngay", "Xem agent", lịch sử, xoá có xác nhận, cảnh báo quy trình có bước chờ người dùng.
- [ ] `npm run lint`, `npm test`, `npm run build`, `npm run check:bundle`; mở app thật, tạo lịch, chụp màn hình → commit.
