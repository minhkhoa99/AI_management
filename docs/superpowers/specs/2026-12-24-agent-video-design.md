# Agent tự dựng video — thiết kế (phần 4 của tự động hoá)

Ngày: 2026-12-24. Nền: `2026-12-24-automation-design.md` mục 6.2. Chủ dự án chọn agent tự dựng video; các
chỗ ghi (tự quyết) là lựa chọn của người làm.

## Mục đích

Từ một chủ đề, agent viết kịch bản, dựng thành file mp4 trên máy, rồi phần 3 tải lên YouTube (hoặc một
hành động khác gửi đi). Không trả phí dịch vụ ngoài, không thêm thư viện vào gói cài.

## Các phương án

- _Skill mẫu kèm script dựng, dùng trình duyệt và ffmpeg có sẵn trên máy_ — chọn (tự quyết). Agent chỉ viết
  HTML/CSS cho từng cảnh, việc nó làm tốt; script lo thời gian, giọng đọc, ghép tiếng, nên kết quả ổn định.
- Remotion: phải `npm install` hàng trăm gói cho mỗi task và có giấy phép riêng cho công ty.
- Để agent tự xoay xở: mỗi lần một kiểu, tốn token, dễ hỏng khi chạy không người trông.
- API tạo video (Veo…): trả phí, cần khoá; có thể thêm sau như một skill khác.

## Cách dùng

1. Ở phòng ban: thêm skill mẫu "Dựng video", gán cho agent dựng (Claude Code, quyền sửa file).
2. Tạo quy trình từ mẫu "Sản xuất video": kịch bản → dựng → kiểm tra.
3. Lịch chọn quy trình đó và hành động YouTube.

Cần trên máy: Edge, Chrome hoặc Chromium; ffmpeg. Thiếu thì script báo rõ và task `failed`, không tự cài.

## Script

`node .aiteam-skills/<skill>/render-video.mjs video.json`. `video.json` gồm kích thước, fps, ngôn ngữ, nhạc
nền và danh sách cảnh; mỗi cảnh có một file HTML, lời đọc hoặc file tiếng, và thời lượng tối thiểu.

- **Hình:** mở từng cảnh bằng trình duyệt headless, đặt mọi animation CSS đúng thời điểm của từng khung rồi
  chụp, nên không phụ thuộc máy nhanh hay chậm. Cảnh dùng canvas thì tự định nghĩa `renderFrame(giây)`.
- **Không có mạng khi dựng:** ảnh và font phải nằm trong thư mục làm việc. File thiếu hoặc lỗi JavaScript
  làm hỏng lệnh kèm tên file, để agent tự sửa.
- **Giọng đọc:** giọng của hệ điều hành theo ngôn ngữ (Windows, `say` của macOS, `espeak-ng` của Linux).
  Không có giọng thì vẫn dựng, có phụ đề mà không có tiếng, và in cảnh báo. Muốn giọng khác thì đặt file
  tiếng cho từng cảnh.
- **Phụ đề** từ lời đọc, bật mặc định.
- **Nhạc nền:** chỉ file có sẵn trong dự án; agent không tự tải nhạc về (bản quyền).
- Cảnh đã dựng được giữ trong thư mục tạm của hệ điều hành và dùng lại khi không đổi: sửa một cảnh chỉ dựng
  lại cảnh đó, và lệnh bị ngắt giữa chừng thì chạy lại là tiếp tục. Tự dọn sau 7 ngày.
- Kèm `xem-nhanh.jpg` ghép ảnh giữa mỗi cảnh, để agent kiểm tra bằng mắt.

## Giới hạn đã biết

- Hình là đồ hoạ động (chữ, hình, ảnh, biểu đồ), không phải cảnh quay.
- 1 phút video 1080p mất khoảng vài phút, tuỳ máy.
- Sandbox của Codex có thể không cho mở trình duyệt; đã hướng dẫn dùng Claude Code cho bước này.

## Kiểm thử

Dựng thật một video ngắn bằng trình duyệt và ffmpeg của máy, kiểm tra thời lượng, luồng hình và tiếng, dùng lại
cảnh, báo lỗi file thiếu. Máy không có hai công cụ này (CI) thì bỏ qua các test đó.
