# Luồng n8n: tự tạo hoặc AI gợi ý, phối hợp với phòng ban — thiết kế

Ngày: 2026-12-26. Nhánh: `feat/n8n-flows`. Trạng thái: **chủ dự án duyệt ngày 2026-12-26**.
Mục ghi _(đề xuất)_ là quyết định của người viết, chủ dự án chưa nói tới; sửa được.

## 1. Mục đích

Chủ dự án muốn dựng các công việc lặp theo giờ một cách linh hoạt, trọn quy trình từ lúc kích hoạt đến kết
quả cuối:

- Tự tạo luồng n8n bằng tay, hoặc chọn AI gợi ý khi cần.
- Luồng giao được việc cho phòng ban; làm xong thì kết quả đi tiếp vào bước sau.
- Bước AI chọn được: giao phòng ban, hoặc chạy độc lập không cần phòng ban.
- Dùng được cả n8n trên máy lẫn n8n cloud; aiteam chỉ lưu URL và API key.

## 2. Mục tiêu, ngoài phạm vi, điều phải tránh

**Mục tiêu**

- Một luồng ghép tự do ba loại bước: bước n8n thường, AI độc lập, giao phòng ban.
- aiteam luôn là bên gọi ra. Không mở cổng, không thêm đường xác thực thứ hai vào `/api`.
- aiteam tắt thì bước đang chờ đứng yên, mở lại thì làm tiếp. Mỗi lần chờ chỉ sinh một việc.

**Ngoài phạm vi**

- Cài, cập nhật hay quản lý tiến trình n8n; trình kéo thả trong aiteam.
- AI sửa luồng đã có trên n8n (có thể đè lên chỉnh sửa tay). Sửa bằng lời chỉ áp dụng cho bản nháp.
- Đăng nhập Gmail, Sheets… thay người dùng: làm trong n8n.
- Thay lịch hiện có của aiteam. Hai cách cùng tồn tại; lịch vẫn gọi webhook n8n được bằng hành động HTTP.

**Điều phải tránh**

- Dữ liệu từ n8n tự chọn engine, quyền, thư mục, phòng ban hay lệnh.
- Trả kết quả nhầm sang bước khác của cùng lần chạy.
- AI tạo luồng rồi tự bật.

## 3. Các phương án đã xét

| Phương án                                              | Đánh giá                          |
| ------------------------------------------------------ | --------------------------------- |
| A. AI dựng, n8n chạy; agent không tham gia             | Gọn nhất, thiếu phần phòng ban    |
| B. A + lịch aiteam chạy agent rồi đẩy sang webhook n8n | Agent chỉ đứng ở đầu luồng        |
| C. Trình kéo thả trong aiteam                          | Làm lại thứ n8n đã có             |
| **D. n8n điều phối, phòng ban/AI là bước giữa luồng**  | **Chủ dự án chọn** (mở rộng từ B) |

Cách nối cho D: n8n gọi vào aiteam thì cloud không tới được `127.0.0.1` và phải mở `/api` ngoài cookie; nên
**aiteam hỏi n8n định kỳ** và trả kết quả qua địa chỉ tiếp tục của node Wait.

### Đã kiểm chứng (n8n 2.50.20 trong Docker, 2026-12-26)

- `POST /api/v1/workflows` tạo luồng ở trạng thái tắt; `POST /api/v1/workflows/:id/activate` bật được.
- `GET /api/v1/executions?status=waiting&workflowId=…&includeData=true` trả lần chạy đang chờ, gồm
  `data.resultData.lastNodeExecuted` (node Wait) và dữ liệu node trước nó, trong đó có `$execution.resumeUrl`
  nếu node đó ghi ra.
- POST tới địa chỉ đó thì luồng chạy tiếp, bước sau đọc được `$json.body`. Thiếu chữ ký: 401. Lần chạy đã
  xong: 409.
- Nhiều bước chờ, vòng lặp: mỗi lần chạy chỉ có một node Wait hoạt động; nhánh song song thứ hai đợi nhánh đầu
  xong. Mọi node Wait và mọi vòng lặp của một lần chạy dùng chung một địa chỉ tiếp tục.
- Claude Code 2.1.358 với `--tools ""`: `tools: []`, AI không đọc được file.
- Chưa thử: n8n cloud.

## 4. Kết nối n8n

- Nhiều kết nối, mỗi kết nối: tên, URL gốc, API key. HTTPS bắt buộc, `http` chỉ cho máy này (như Custom API).
- Key mã hoá bằng `SECRET_VAULT`, API chỉ trả 4 ký tự cuối, đổi máy chủ phải nhập lại. Từ chối redirect.
- Địa chỉ `127.0.0.1` bị từ chối kèm hướng dẫn dùng `localhost`: cookie không phân biệt cổng, mở n8n ở
  `127.0.0.1` thì trình duyệt gửi cả `aiteam_session` cho n8n.
- "Kiểm tra" gọi danh sách luồng và báo rõ: không kết nối được, sai key, hoặc API không có (bản dùng thử cloud).
- Xoá kết nối bị chặn khi còn việc đang làm; luồng trên n8n không bị đụng tới.

## 5. Bước việc

Người dùng định nghĩa **bước việc** trong aiteam. Trong n8n chỉ có mã bước và dữ liệu đầu vào. Vì vậy sửa
luồng n8n, hoặc nội dung lạ lọt vào luồng (email, trang web), không đổi được quyền hay nơi chạy.

Mỗi bước việc: tên, yêu cầu cho AI, dạng kết quả (chữ, hoặc JSON kèm mô tả trường), và một trong ba cách chạy:

| Cách chạy             | Ai làm                               | Cấu hình                                                                 |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| **Phòng ban**         | Task thường qua `CreateTaskUseCase`  | Mẫu task như lịch (phòng, người nhận, quy trình, thư mục), cách duyệt    |
| **Độc lập: trả lời**  | Engine + model, một lượt             | Không sửa file, không lệnh, không mạng; thư mục tạm rỗng                 |
| **Độc lập: làm việc** | Engine + model, trong worktree riêng | Thư mục được phép, `edit_workspace`, bật/tắt mạng; không dùng Custom API |

- Duyệt: "Chờ tôi duyệt" (mặc định) hoặc "Tự động hoàn toàn".
- **Đọc file trên máy.** Nội dung lạ (vd. email) có thể lừa AI đọc file rồi gửi nội dung về n8n; thư mục tạm
  rỗng không ngăn được, vì quyền `read_only` hiện tại vẫn đọc file được. Nên bước độc lập kiểu trả lời _(đề
  xuất)_:
  - Claude Code chạy với `--tools ""` (không công cụ nào), Custom API vốn không có công cụ: được chọn tự động
    hoàn toàn. Đã thử thật cờ này ở đợt 2.
  - Codex và Antigravity chưa có cách tắt hết công cụ đã kiểm chứng: bắt buộc "Chờ tôi duyệt".
- Phòng ban và độc lập kiểu làm việc vốn đọc được file; chọn tự động hoàn toàn thì form cảnh báo rõ rủi ro trên.
- Từ chối kết quả của bước độc lập: kèm góp ý thì chạy lại, không giới hạn số lần (như lịch); chọn "Bỏ bước
  này" thì trả `ok: false`, mã `REJECTED` _(đề xuất)_.
- Giới hạn mỗi bước việc _(đề xuất)_: làm một việc một lúc, tối đa 20 việc mỗi ngày (sửa được). Việc vượt mức
  đứng chờ, không mất. Giữ worktree của 20 việc gần nhất, như lịch.
- Độc lập kiểu làm việc dùng lại `TaskWorkspace` (nhánh `agent/<mã>`), `AgentRunPreparer`,
  `AgentSessionSupervisor` và mọi luật chặn lệnh của engine. Không tạo phòng hay agent ẩn. Không tự merge.
- Mỗi luồng n8n phải được bật "Cho phép giao việc" trong aiteam. Mặc định tắt; lúc bật thì báo có bao nhiêu
  việc đang chờ sẵn. Tắt đi thì không nhận việc mới, việc đã nhận vẫn làm xong và trả kết quả.
- Xoá phòng đang được bước việc dùng: chặn, như lịch. Bỏ thư mục được phép thì không chặn (lịch cũng vậy):
  việc kế tiếp báo lỗi trên bước và đứng chờ.

### Mẫu dán vào n8n

aiteam cho nút "Sao chép bước" (JSON hai node, dán thẳng vào trình soạn thảo n8n):

1. Node Set "Giao việc aiteam": `aiteam = { version: 1, stepId }`, `input`, `resumeUrl = $execution.resumeUrl`.
2. Node Wait "Chờ aiteam": tiếp tục bằng webhook, POST, không giới hạn thời gian.

Mỗi lần giao đúng một item; nhiều item thì trả lỗi kèm gợi ý dùng Aggregate hoặc Loop _(đề xuất)_.

## 6. Nhận việc và trả kết quả

Chạy trong `TaskSchedulerLoop` (`addPassPreparation`), sau bước khôi phục; tối đa mỗi 10 giây một lần, giãn dần
tới 5 phút khi lỗi. Chỉ hỏi các luồng đã cho phép. Lấy danh sách không kèm dữ liệu trước, chỉ đọc dữ liệu của
lần chờ chưa biết; mọi phản hồi qua zod và có giới hạn 5 MB.

1. Đọc item của node ngay trước node Wait đang chờ. Không có `aiteam` hợp lệ thì bỏ qua: đó là node Wait của
   người dùng.
2. Ghi yêu cầu với khoá duy nhất (kết nối, lần chạy, node Wait, số lượt chạy của node). Bước phòng ban ghi task
   và yêu cầu trong cùng transaction.
3. `resumeUrl` phải cùng origin với kết nối và nằm dưới `/webhook-waiting/`; khác thì báo lỗi cấu hình
   `WEBHOOK_URL`. Địa chỉ này chứa chữ ký: coi là bí mật, mã hoá khi lưu, không ghi log, không trả ra API.
4. `input` tối đa 50 KB _(đề xuất)_, đặt vào prompt dưới dạng dữ liệu tham khảo, nói rõ không phải chỉ thị.
   Với phòng ban, `input` lưu cùng yêu cầu và vào prompt thành một mục riêng, vì mô tả task chỉ chứa 10.000 ký tự.
5. Xong thì POST về:

```json
{ "ok": true, "text": "…", "data": { }, "taskCode": "T-142" }
{ "ok": false, "error": { "code": "TASK_FAILED", "message": "…" } }
```

**Kết quả của phòng ban** không lấy từ báo cáo: báo cáo bị cắt ở 4.000 ký tự, và báo cáo cuối có thể là nhận xét
của QC. Dùng cách của bước gửi trong lịch:

- Người dùng chọn **bước làm ra kết quả** (mặc định theo `chooseOutputStep`). Agent ở bước đó phải có quyền sửa
  và không dùng Custom API, và ghi kết quả vào thư mục `.aiteam-outbox`.
- Bước đó xong thì nền tảng đọc và kiểm định dạng ngay, **trước khi** duyệt. Sai thì trả lại agent kèm lỗi, tối
  đa 2 lần rồi task `failed`. Bản chụp đã kiểm là thứ được xem, duyệt và trả về.
- Cổng `TaskOutbox` hiện chỉ phục vụ lịch; mở rộng để module n8n cũng cung cấp được, orchestration vẫn không
  biết n8n.

Bước độc lập trả JSON sai mô tả: hỏi lại AI một lần, cũng trước khi duyệt; vẫn sai thì `ok: false`. Task
`failed` hoặc bị huỷ cũng trả `ok: false` để luồng rẽ nhánh. Kết quả tối đa 1 MB _(đề xuất)_.

**Trạng thái yêu cầu:** `received → working → (waiting_approval) → returning → returned`, hoặc `abandoned`.
Từ chối có góp ý: `waiting_approval → working`.

- Mọi bước chờ trong một lần chạy có thể dùng chung một địa chỉ. Trước **mỗi** lần gửi, kể cả gửi lại, phải
  đọc lần chạy và chắc rằng nó vẫn chờ đúng node, đúng lượt đó. Không còn chờ ở đó: `returned` nếu đã từng
  gửi, ngược lại `abandoned`.
- `returning` ghi xuống đĩa trước khi gọi mạng. Lỗi mạng thì kiểm tra lại như trên rồi mới gửi tiếp.
- Lần chạy bị dừng trên n8n: `abandoned`; task phòng ban vẫn giữ, chỉ không gửi kết quả.
- "Chạy lại" một task đã trả kết quả không gửi lần hai.
- Khởi động lại: bước độc lập đang chạy thì chạy lại từ đầu; bước phòng ban theo task của nó.
- Hết hạn mức: bước độc lập chờ tới giờ reset theo cùng quy tắc với task; bước phòng ban đã có sẵn.
- Thời gian tối đa: trả lời 10 phút, làm việc 60 phút _(đề xuất)_. Tối đa 2 bước độc lập cùng lúc _(đề xuất)_.
  Bộ hỏi một lượt hiện có giới hạn cứng 3 phút và không chờ hạn mức, nên bước độc lập cần bộ chạy riêng trên
  `AgentSessionSupervisor`.

## 7. AI gợi ý luồng

`POST` mô tả việc + engine/model → bản nháp, không lưu gì. Theo mẫu `ProposeMembersUseCase` (hỏi một lượt, chỉ
đọc, không mạng).

- Prompt gồm: mô tả, danh sách bước việc và phòng ban sẵn có, và danh mục node được kiểm chứng kèm
  `typeVersion` và tham số mẫu (hẹn giờ, webhook, HTTP, IF, Set, Merge, Loop, Gmail, Sheets, Telegram, Slack…).
- AI được đề xuất bước việc mới. Người dùng xác nhận từng bước; cách chạy và quyền do người dùng chọn, AI
  không đề xuất quyền.
- Kiểm bằng zod: chỉ node trong danh mục, nối dây hợp lệ, có đúng một điểm bắt đầu, bỏ mọi `credentials`. Chạy
  lệnh, SSH, đọc ghi file trên máy chủ, node cộng đồng: từ chối. Node Code và HTTP: cho phép, đánh dấu "cần
  xem kỹ" và hiện toàn bộ nội dung.
- Sai thì gửi lại lỗi cho AI một lần; vẫn sai thì báo người dùng.
- "Sửa bằng lời": gửi bản nháp hiện tại kèm góp ý, nhận bản nháp mới.
- Tạo trên n8n luôn ở trạng thái tắt. aiteam hiện việc còn lại: tài khoản cần gắn, rồi nút bật.

## 8. Giao diện

Thêm hai tab vào "Tự động hoá": **Luồng n8n** và **Bước việc**. Kết nối n8n nằm ở Cài đặt.

```
Tự động hoá   [Lịch] [Hành động] [Luồng n8n] [Bước việc]
n8n trên máy ▾                          [AI gợi ý luồng] [+ Tự tạo]
Bài viết cà phê hằng ngày     [Bật]   Cho phép giao việc [Có]
  08:00 → Đọc Sheets → Phòng Content → Đăng Facebook
  Lần gần nhất: đang chờ Phòng Content (T-142)      [Xem task] [Mở n8n]
Phân loại email               [Tắt]   Cho phép giao việc [Không]
```

- "Tự tạo" và "Mở n8n" mở n8n ở tab mới. Không nhúng iframe.
- Mỗi luồng xem được 10 yêu cầu gần nhất: đầu vào, kết quả, trạng thái, lý do lỗi, diff nếu có. Nội dung hiện
  dạng chữ.
- Yêu cầu chờ duyệt của bước độc lập hiện ở đây và trong danh sách chờ duyệt chung. Bảng `approvals` bắt buộc có
  task, nên trạng thái duyệt nằm ở `n8n_step_requests`; chuông gộp hai nguồn trên giao diện.

## 9. Kiến trúc

- Module mới `apps/server/src/modules/n8n/` theo khung chung. Phụ thuộc orchestration (tạo task, theo dõi kết
  thúc) và providers (engine, kho khoá). Orchestration không biết n8n.
- Cổng `N8nGateway` (application) với một hiện thực HTTP; domain không biết định dạng của n8n ngoài phần dịch ở
  adapter.
- Migration chia theo đợt: `021` chỉ có `n8n_connections`; `n8n_steps`, `n8n_flow_permissions`,
  `n8n_step_requests` thêm bằng migration mới của đợt 2. Giá trị liệt kê
  khai ở `packages/contracts`.
- Không thêm dependency. Web tải các tab mới theo yêu cầu để giữ ngân sách bundle.
- Log chỉ có id, trạng thái, mã lỗi.

## 10. Chia đợt

Mỗi đợt một kế hoạch, một PR, dùng được ngay.

1. **Kết nối, danh sách luồng, AI gợi ý** (bước n8n thường): mục 4, 7, phần luồng của mục 8.
2. **Bước việc: phòng ban và độc lập kiểu trả lời**: mục 5, 6. AI gợi ý dùng được bước việc. _Đã xong, đã thử
   với n8n 2.50.20: vòng lặp hai email, duyệt và làm lại kèm góp ý, tắt aiteam giữa chừng, huỷ lần chạy trên n8n,
   email giấu lệnh đọc file, dán bước vào trình soạn thảo, AI gợi ý luồng có bước việc._
3. **Độc lập kiểu làm việc, và trả file** (ảnh, tài liệu) cho bước sau. Trước đợt này kết quả là chữ/JSON; cách
   chuyển file thiết kế thêm khi tới.

## 11. Kiểm thử

- Contract test cho phản hồi API n8n trên bản ghi thật đã làm sạch.
- Unit: khoá chống trùng, kiểm tra trước khi gửi lại, từ chối origin lạ, lọc node, `input` quá cỡ,
  giới hạn mỗi bước, bước trả lời không có công cụ nào.
- Tích hợp với n8n giả: hai bước chờ trong một lần chạy, vòng lặp, app tắt lúc `returning`, lần chạy bị dừng.
- Thử tay với n8n thật trên máy ở mỗi đợt; cloud do chủ dự án thử vì cần tài khoản trả phí.
