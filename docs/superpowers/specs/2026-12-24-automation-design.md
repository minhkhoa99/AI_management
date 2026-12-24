# Tự động hoá: lịch định kỳ, bước gửi, chống trùng — thiết kế

Ngày: 2026-12-24. Nhánh: `feat/automation` (tách từ `master` 71ecd0e, bản 0.5.0).

## 1. Mục đích

Chủ dự án muốn đặt lịch một lần rồi agent tự làm khi đến giờ, cho nhiều loại việc khác nhau:

- **Task code hẹn giờ:** đến giờ agent code, chủ dự án vẫn duyệt.
- **Tự động hoá không cần duyệt:** đăng bài, gửi mail tìm việc, viết CV… Phải linh hoạt cho việc mới,
  không gửi trùng.
- Cả hai: có màn xem agent thực hiện, lỡ giờ thì chạy bù.

## 2. Mục tiêu, ngoài phạm vi, điều phải tránh

**Mục tiêu**

- Lịch tạo task thường của nền tảng: quy trình, duyệt, diff, xem trước, chờ hạn mức dùng lại nguyên vẹn.
- Thêm một loại việc gửi mới bằng cấu hình, không phải sửa code nền tảng.
- Một mục (cùng hành động, cùng khoá) không tự gửi quá một lần, kể cả khi thử lại, chạy bù hay app tắt
  đột ngột.
- Xem được: agent đang làm, nội dung đúng như sẽ gửi, kết quả từng mục.

**Ngoài phạm vi**

- Tự merge code; lịch theo tháng hoặc biểu thức cron; chạy khi `aimanagement` không mở.
- Đăng nhập OAuth ngoài YouTube (phần 3); API khác cần nhiều lần gọi nối tiếp (dùng loại lệnh ở phần 5).
- Tài liệu QA đính kèm trong mẫu của lịch; agent Custom API ở lịch có bước gửi (không ghi được file).

**Điều phải tránh**

- Agent thấy token, tự chọn hành động, địa chỉ máy chủ hay lệnh sẽ chạy.
- Tự gửi lại khi không chắc lần trước đã gửi hay chưa.
- Mở lại app sau nhiều ngày rồi chạy bù hàng loạt.
- Bấm "Chạy thử" mà vẫn gửi thật.

## 3. Các phương án đã xét

**Lịch:** (a) _tạo task mới mỗi lần đến giờ_ — chọn; (b) chạy lại mãi một task: lẫn lịch sử và diff;
(c) cron của hệ điều hành: vướng xác thực phiên, phải làm riêng từng hệ điều hành.

**Nền code của mỗi lần chạy:** chủ dự án chọn _từ `HEAD` của repo_, không nối tiếp nhánh lần trước.
Kết quả lần trước chỉ có mặt ở lần sau khi đã merge.

**Bước gửi:** chủ dự án chọn _hành động do người dùng cấu hình_. Loại: viết sẵn từng kênh (mỗi việc
mới phải code thêm); agent tự gửi (agent cầm token, không bảo đảm chống trùng).

## 4. Phần 1: lịch định kỳ

### 4.1 Lịch

- Kiểu: mỗi N giờ (1–24, tính từ giờ bắt đầu), hằng ngày lúc HH:mm, các ngày trong tuần lúc HH:mm.
  Theo giờ của máy; lưu mốc kế tiếp bằng UTC (`next_due_at`), tính bằng giờ địa phương để đúng cả khi
  đổi giờ mùa.
- Mẫu task: các trường của `createTaskRequestSchema`. Lịch thuộc một phòng.
- Sửa, xoá, bật/tắt, "Chạy ngay" (không đổi mốc kế tiếp; bị từ chối khi lần trước chưa xong).
- Xoá lịch giữ các task đã tạo. Xoá phòng bị chặn khi còn lịch.

### 4.2 Khi đến giờ

Kiểm tra trong vòng lặp có sẵn (`TaskSchedulerLoop`), sau bước khôi phục lúc khởi động. Với lịch đang bật
và `next_due_at <= now`:

1. Còn bất kỳ lần chạy nào của lịch chưa kết thúc, kể cả lần cũ được chạy lại (`FINISHED_TASK_STATUSES`; chờ duyệt và tạm dừng là chưa kết thúc) → để
   nguyên `next_due_at`. Lần đợi vì vậy luôn chỉ có một.
2. Ngược lại, trong một transaction: ghi lần chạy với mốc bị lỡ gần nhất (duy nhất theo lịch + mốc), tạo
   task, đặt `next_due_at` = mốc đầu tiên sau hiện tại.

Hệ quả: lỡ nhiều mốc chỉ chạy bù một lần. Trễ hơn 5 phút thì ghi nhãn "Chạy bù". Bật lại lịch hoặc đổi
giờ thì tính lại mốc từ hiện tại, không bù quãng đã tắt.

Không tạo được task (phòng tắt, thư mục không còn…) → ghi lý do trên lịch, giữ mốc, thử lại mỗi phút.

### 4.3 Duyệt

Mỗi lịch có công tắc **Chờ tôi duyệt** (mặc định bật) / **Tự động hoàn toàn**, và một **bước làm ra kết
quả**: bước agent của quy trình tạo ra code hoặc nội dung (mặc định: bước agent cuối cùng không phải bước
QC; không có quy trình thì là cả task).

- Bật: khi xong việc, task tạo yêu cầu duyệt cuối (loại duyệt mới `final_review`) và vào
  `waiting_approval`. Từ chối → quay về bước làm ra kết quả kèm góp ý, không giới hạn số lần vì do người
  dùng quyết. Bước cuối của quy trình đã là "Bạn duyệt" thì không hỏi lần hai, và từ chối ở đó theo luật
  của quy trình.
- Tắt: không thêm bước duyệt. Bước "Bạn duyệt" có sẵn trong quy trình vẫn có hiệu lực; form cảnh báo.
- Tắt mà agent xin duyệt việc nhạy cảm: nền tảng tự từ chối, bảo agent làm tiếp mà không làm việc đó;
  xin lần hai trong cùng bước thì task `failed`. Không bao giờ tự đồng ý.

### 4.4 Dọn dẹp

Mỗi lần chạy để lại một worktree. Giữ worktree của 20 lần gần nhất mỗi lịch; lần cũ hơn đã kết thúc thì
lưu mốc rồi gỡ worktree, giữ task và nhánh `agent/<taskId>`.

## 5. Phần 2: bước gửi

### 5.1 Hành động

Người dùng tạo hành động dùng chung cho nhiều lịch, gồm:

- **Trường dữ liệu**: tên, kiểu (chữ hoặc file), bắt buộc hay không, mô tả cho agent.
- **Khoá chống trùng**: chọn một hoặc nhiều trường, vd. `email` + `vi_tri`. Chuẩn hoá trước khi so: NFC,
  bỏ khoảng trắng thừa, chữ thường. Không chọn thì dùng băm toàn bộ nội dung, gồm cả file.
- **Bí mật**: mã hoá như khoá Custom API, API chỉ trả 4 ký tự cuối, đổi máy chủ phải nhập lại.
- **Cấu hình theo loại**:
  - _HTTP_: phương thức, URL, header, thân JSON / form / multipart. `{{truong}}` chỉ thay trong giá trị
    chuỗi (JSON được parse trước rồi mới thay) và trong đường dẫn/query đã mã hoá, không bao giờ trong
    máy chủ. Từ chối redirect.
  - _Email SMTP_: máy chủ, cổng, TLS bắt buộc, tài khoản, người gửi; mẫu người nhận, tiêu đề, nội dung,
    file đính kèm. Xuống dòng trong trường dùng cho header bị từ chối.

### 5.2 Agent xuất nội dung

Prompt của task có bước gửi mô tả trường dữ liệu, số mục tối đa và danh sách 50 mục đã gửi gần nhất
(dữ liệu tham khảo, không phải chỉ thị). Agent ghi `.aiteam-outbox/items.json` trong thư mục làm việc;
thư mục này nằm ngoài git và được dọn khi task bắt đầu. Prompt nói rõ: không tự gửi, và ghi outbox không
phải việc nhạy cảm cần xin duyệt.

Thư mục nằm trong worktree của task gốc. Chỉ agent ở bước làm ra kết quả được giao việc ghi file, nên
agent đó phải có quyền sửa và không dùng Custom API; task con và phòng nhận bàn giao không ghi outbox.
Lịch có bước gửi mà cấu hình không thoả thì không lưu được.

Mỗi lần bước làm ra kết quả hoàn thành, nền tảng đọc file bằng zod. File đính kèm phải là file thường nằm trong worktree (tối đa
10 MB mỗi file, 20 MB mỗi mục) và được chép sang thư mục dữ liệu. Bản chụp này là thứ được xem, duyệt và
gửi; sửa worktree sau đó không đổi nội dung gửi. Bước
chạy lại thì bản chụp mới thay bản cũ. Sai định dạng → trả lại agent kèm lỗi, tối đa 2 lần rồi
task `failed`. Danh sách rỗng là hợp lệ ("không có gì để gửi").

### 5.3 Gửi và chống trùng

Mục được gửi sau khi task `succeeded`, lần lượt từng mục, tối đa theo giới hạn của lịch (mặc định 5,
trần 50). Mục vượt giới hạn được ghi "Bỏ qua: vượt giới hạn".

| Trạng thái | Nghĩa                                              | Giữ khoá |
| ---------- | -------------------------------------------------- | -------- |
| `draft`    | bản chụp, task chưa `succeeded`; không bao giờ gửi | không    |
| `pending`  | chờ gửi, hoặc chờ thử lại                          | có       |
| `sending`  | đã ghi xuống đĩa trước khi gọi mạng                | có       |
| `sent`     | bên nhận xác nhận                                  | có       |
| `unknown`  | "Cần kiểm tra": không rõ đã gửi chưa               | có       |
| `failed`   | chắc chắn chưa gửi                                 | không    |
| `skipped`  | trùng khoá, hoặc vượt giới hạn                     | không    |
| `trial`    | chạy thử, không bao giờ gửi                        | không    |

- Khi task `succeeded`, trong cùng transaction: `draft` → `pending` và giữ khoá, hoặc `skipped` nếu trùng.
  Màn duyệt báo trước mục nào đang trùng. Task bị xoá thì xoá `draft`; task `failed` thì giữ, vì "Chạy lại" có thể
  hoàn thành mà không làm lại bước ra kết quả.
- Mỗi lần chạy chỉ chốt gửi một lần. Task đã xong mà được yêu cầu sửa và chạy lại thì không gửi thêm.
- Lịch sử gửi và khoá còn nguyên khi xoá task hoặc lịch. Xoá hành động đã có lịch sử là lưu trữ, không xoá
  dòng. Trường dùng làm khoá bị khoá lại sau lần gửi đầu; muốn đổi thì sao chép thành hành động mới.
- Nội dung đã dựng được đóng băng trong bản chụp; máy chủ và bí mật luôn lấy cùng nhau từ cấu hình hiện
  tại lúc gửi.
- Khoá duy nhất theo (hành động, khoá) bằng unique index một phần, nên hai lịch dùng chung hành động cũng
  không gửi trùng nhau.
- Chắc chắn chưa gửi (không phân giải được tên, bị từ chối kết nối, HTTP 429, SMTP 4xx): thử lại tối đa 3
  lần có giãn cách. HTTP 4xx khác, SMTP 5xx: `failed`.
- Hết giờ chờ, đứt kết nối sau khi đã gửi dữ liệu, HTTP 5xx, app tắt lúc `sending`: `unknown`.
- `unknown` chỉ người dùng xử lý: "Đã gửi rồi" → `sent`, hoặc "Gửi lại". `failed` có nút "Gửi lại".
- App tắt khi còn `pending`: gửi tiếp khi mở lại.

Giới hạn đã biết: khoá do agent điền từ dữ liệu nó tìm được. Hai cách viết khác nhau của cùng một vị trí
là hai khoá khác nhau; nên chọn trường ổn định (email, URL tin tuyển dụng).

### 5.4 Chạy thử

Nút "Chạy thử" chạy trọn phần của agent và ghi mục ở `trial`, cho xem nội dung đã dựng. Bỏ qua duyệt cuối
và mọi bước "Bạn duyệt" (ghi rõ trên nhật ký); việc nhạy cảm bị từ chối như lịch tự động. Lần chạy thử
không chặn lịch thật. Không có đường nào từ `trial` sang gửi.

## 6. Các phần sau

### 6.1 Phần 3: hành động YouTube

Chủ dự án duyệt hướng này ngày 2026-12-24; chi tiết viết thành thiết kế riêng trước khi làm. Đã chốt: đăng
nhập Google một lần bằng dự án Google Cloud của người dùng, token mã hoá và agent không thấy; tải lên
từng phần, tiếp tục được khi đứt mạng; giới hạn 10 MB ở 5.2 không áp dụng cho file video; mặc định luôn
gửi rõ `privacyStatus: private` (API mặc định công khai); người dùng chọn chế độ hiển thị và khai báo nội
dung AI (`containsSyntheticMedia`); màn xem có trình phát video.

### 6.2 Phần 4: agent tự dựng video

Chủ dự án chọn agent tự dựng video từ kịch bản, ảnh, giọng đọc (không phải người dùng bỏ video sẵn vào
thư mục). Hướng: agent viết video bằng code và render trên máy. Công cụ, giọng đọc, nguồn ảnh và nhạc,
thời gian render cần thiết kế riêng.

### 6.3 Phần 5: hành động loại lệnh

Lệnh do người dùng viết chạy qua shell, giống lệnh kiểm thử. Dữ liệu của agent chỉ đi qua stdin (JSON),
bí mật qua biến môi trường, không bao giờ ghép vào lệnh. Mã thoát 0 = đã gửi, 10 = chắc chắn chưa gửi,
còn lại = `unknown`.

## 7. Giao diện

Mục mới "Tự động hoá" (`/automations/`), hai tab: Lịch, Hành động.

```
Tự động hoá   [Lịch] [Hành động]                       + Tạo lịch
Gửi mail tìm việc     Thứ 2–6 08:00 · Tự động        [Bật]
  Phòng Content · lần tới 25/12 08:00 · Gửi: Email ứng tuyển
  Đang chạy: T-142      [Xem agent] [Chạy ngay] [Chạy thử]
  25/12 T-142  đang làm
  24/12 T-139  Chạy bù   3 đã gửi · 1 trùng · 1 cần kiểm tra  [Xem]
```

- "Xem agent" mở `/monitor/?agent=…&task=…` (code, diff, terminal, giao diện web).
- "Xem" một lần chạy: từng mục với nội dung đã dựng đúng như gửi (bí mật bị che), file đính kèm, trạng
  thái, thời điểm, phản hồi rút gọn. Nội dung hiện dạng chữ, không render HTML của agent.
- Yêu cầu duyệt cuối của lịch có bước gửi dẫn tới đúng màn này.

## 8. Kiến trúc

- Module mới `apps/server/src/modules/automation/` theo khung module chung; tạo task qua
  `CreateTaskUseCase`. Orchestration biết về tự động hoá chỉ qua cổng (kết thúc task, bổ sung prompt).
- Enum, schema ở `packages/contracts`. Migration 017 cho phần 1, 018 cho phần 2; phần sau lấy số kế tiếp.
- Cập nhật trực tiếp qua SSE có sẵn.
- Log chỉ có id, trạng thái, mã lỗi; không ghi nội dung, người nhận hay bí mật.
- Email: dùng `nodemailer` (bundle vào server) — chủ dự án đồng ý ngày 2026-12-24.
- Migration 017 dựng lại bảng `approvals` để thêm `final_review` vào `CHECK`.
- Kho bí mật dùng lại `AesGcmSecretVault`.

## 9. Kiểm thử

- Tính mốc kế tiếp: ba kiểu lịch, đổi giờ mùa, qua nửa đêm, lỡ nhiều mốc.
- E2E với engine giả: đến giờ, chạy bù một lần, không chồng, duyệt cuối, từ chối rồi làm lại.
- Chống trùng: thử lại, chạy bù, hai lịch chung hành động, app tắt lúc `sending`, chạy thử không gửi.
- Máy chủ HTTP và SMTP giả trên loopback cho từng nhánh kết quả ở 5.3.
- Bảo mật: symlink trong outbox, chèn header, thay biến vào máy chủ, bí mật trong log và API.

## 10. Thứ tự

Mỗi phần một PR và dùng được ngay: (1) lịch; (2) bước gửi HTTP + email; (3) YouTube; (4) agent dựng video;
(5) loại lệnh. Phần 3 và 4 có thiết kế riêng.

## 11. Để người làm quyết

Tên bảng và endpoint, chia file, khoảng giãn cách khi thử lại, chi tiết bố cục trong hệ thiết kế có sẵn.
