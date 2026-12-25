# Vai tự nhập và AI gợi ý phân cấp phòng ban

Chủ dự án duyệt ngày 25/12/2026. Thay quyết định Giai đoạn 1 "vai trò là danh sách cố định".

## Vai tự nhập

- `AgentRole` là chữ: khoá có sẵn trong `AGENT_ROLES` hoặc tên người dùng nhập (tối đa 40 ký tự; chữ, số,
  khoảng trắng và `_ & / + . -`, nên an toàn khi đặt vào prompt).
- `agentRoleSchema` chuẩn hoá: gộp khoảng trắng, NFC; gõ đúng khoá hay nhãn có sẵn ("dev", "Video Producer")
  thành khoá đó. Từ chối tên trùng người phụ trách đặc biệt ("user", "department", "Bạn", "Phòng khác"…).
- So hai vai bằng `isSameRole` (không phân biệt hoa thường), hiện vai bằng `describeRole`.
- Bước quy trình chọn được vai tự nhập đang có trong phòng.
- CSDL (migration 020) không liệt kê vai nữa; chỉ giữ độ dài và cấm `user`/`department` cho agent.

Phương án đã bỏ: thêm chức danh hiển thị bên cạnh vai cố định. Đơn giản hơn nhưng quy trình không giao việc
được cho vai đó.

## AI gợi ý phân cấp

- `POST /api/departments/:id/member-proposals` `{ goal, provider, connectionId?, model? }`: hỏi AI một lần (chỉ đọc,
  không mạng, tối đa 3 phút, một lần mỗi phòng), trả danh sách nháp, không lưu gì. Không cần phòng có agent.
- `POST /api/departments/:id/member-batches` `{ provider, connectionId?, model?, members }`: tạo tất cả trong một
  transaction. Tối đa 12 người; `reportsToIndex` phải trỏ người đứng trước nên không có vòng lặp.
- Người cũ không bị xoá, sửa hay chuyển. Cấp trên AI ghi sai thì gắn vào trưởng phòng.
- Agent mới chỉ đọc, không mạng; AI không đề xuất quyền.
- Giao diện: xem trước, sửa tên và vai, bỏ người (cấp dưới chuyển lên cấp trên kế tiếp), rồi tạo.
