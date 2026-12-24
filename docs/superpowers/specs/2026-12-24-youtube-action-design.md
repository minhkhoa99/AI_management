# Hành động YouTube — thiết kế (phần 3 của tự động hoá)

Ngày: 2026-12-24. Nền: `2026-12-24-automation-design.md` mục 5 và 6.1. Chủ dự án đã duyệt hướng và yêu cầu
làm tiếp; các chỗ ghi (tự quyết) là lựa chọn của người làm.

## Mục đích

Lịch tạo ra một file video, nền tảng tự tải lên kênh của người dùng. Agent không thấy token, không chọn
kênh hay chế độ hiển thị. Chống trùng, xem trước, chạy thử dùng nguyên khung của phần 2.

## Các phương án

- _Một loại hành động mới `youtube` trong khung có sẵn_ — chọn.
- Dùng loại HTTP: không làm được, vì cần làm mới token và tải lên nhiều lần gọi.
- Script của người dùng qua loại lệnh: vẫn dùng được, nhưng người dùng phải tự lo đăng nhập.

## Đăng nhập

- Người dùng tạo OAuth client loại "Desktop app" trong Google Cloud của họ, bật YouTube Data API v3, dán
  Client ID và Client secret vào hành động, rồi bấm "Kết nối".
- Nền tảng mở một cổng tạm ở `127.0.0.1` (5 phút, một lần dùng), tạo `state` ngẫu nhiên và PKCE S256, trả
  URL đăng nhập cho giao diện mở. Google chuyển về cổng tạm đó, không phải cổng của giao diện: cookie phiên
  là `SameSite=Strict` nên không dùng được ở đây, và như vậy `/api` không phải mở thêm đường nào.
- Quyền xin: `youtube.upload` để tải lên, `youtube.readonly` để hiện đúng tên kênh sẽ nhận video.
- Refresh token mã hoá cùng chỗ với bí mật khác; API chỉ trả tên kênh. Đổi Client ID thì phải kết nối lại.
- Ứng dụng Google ở trạng thái "Testing" thì token hết hạn sau 7 ngày: giao diện nhắc chuyển sang
  "In production".

## Tải lên

- Mẫu tiêu đề, mô tả, thẻ; một trường file bắt buộc là video (mp4, m4v, mov, webm, mkv; tối đa 2 GB, tự
  quyết), không tính vào giới hạn 10/20 MB.
- Người dùng chọn: hiển thị (mặc định riêng tư), khai báo nội dung AI (mặc định có), dành cho trẻ em (mặc
  định không). Ba giá trị này được chụp cùng nội dung, để thứ đã duyệt là thứ được gửi, và luôn gửi rõ ràng.
- Tải theo khối 8 MB bằng giao thức resumable. Đứt mạng thì hỏi YouTube đã nhận tới đâu rồi gửi tiếp.

| Tình huống                                                      | Kết quả                                  |
| --------------------------------------------------------------- | ---------------------------------------- |
| YouTube trả video ID                                            | `sent`, kèm link và chế độ hiển thị thật |
| Mất quyền (`invalid_grant`), hết hạn mức, nội dung bị từ chối   | `failed`                                 |
| Lỗi mạng hoặc app tắt khi khối cuối chưa gửi: chưa thể có video | thử lại, tải từ đầu                      |
| Lỗi sau khi đã gửi khối cuối và hỏi lại cũng không rõ           | `unknown`                                |

## Xem trước

Màn nội dung có trình phát. File được phục vụ kèm `Range` để tua; chỉ các đuôi video trên có kiểu nội dung
video, mọi file khác vẫn là tải về.

## Ngoài phạm vi

Ảnh bìa, phụ đề, danh sách phát, đặt giờ công khai, kiểm tra video xử lý xong hay bản quyền.

## Kiểm thử

Google giả trên loopback: đăng nhập (đúng/sai `state`, từ chối, thiếu quyền), tải nhiều khối, đứt giữa
chừng rồi tiếp, phiên hết hạn, đứt sau khối cuối, `invalid_grant`, token không lộ qua API.
