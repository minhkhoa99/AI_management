import type { SkillTemplateDefinition } from '../skill-templates';
import renderVideoScript from './render-video.skill.mjs';

/** "Dựng video": the agent writes one HTML page per scene, the script turns them into an mp4. */
export const VIDEO_SKILL: SkillTemplateDefinition = {
  id: 'make-video',
  name: 'Dựng video',
  description: 'Dùng khi phải tạo ra một file video (mp4) từ kịch bản, chữ, ảnh hoặc số liệu.',
  files: [{ path: 'render-video.mjs', text: renderVideoScript }],
  body: `# Dựng video

Video gồm nhiều cảnh. Mỗi cảnh là một trang HTML bạn viết; script \`render-video.mjs\` (cùng thư mục với file này) chụp từng khung, thêm giọng đọc, phụ đề, nhạc nền và ghép thành mp4. Không cài thêm gì, không dùng công cụ khác.

## Các bước

1. Viết lời đọc trước, chia thành cảnh 4–12 giây. Câu ngắn, dễ nghe. Số liệu và sự kiện phải có nguồn, không bịa.
2. Tạo thư mục \`video/\`, mỗi cảnh một file \`video/canh-01.html\`, \`video/canh-02.html\`…, dùng chung \`video/chung.css\`.
3. Viết \`video/video.json\`.
4. Chạy (lệnh có thể mất nhiều phút: đặt thời gian chờ tối đa; bị ngắt thì chạy lại, cảnh xong rồi không dựng lại):
   \`node <thư mục của skill này>/render-video.mjs video/video.json\`
   Kết quả: \`.aiteam-outbox/video.mp4\` và \`.aiteam-outbox/xem-nhanh.jpg\`. Task không yêu cầu ghi \`.aiteam-outbox/items.json\` thì thêm nơi lưu ở cuối lệnh, vd. \`video/video.mp4\`.
5. Mở \`xem-nhanh.jpg\` xem từng cảnh: chữ có bị tràn, bị phụ đề che, quá nhỏ hay lỗi font không. Sửa cảnh hỏng rồi chạy lại.

## video.json

\`\`\`json
{
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "language": "vi-VN",
  "captions": true,
  "music": { "file": "nhac.mp3", "volume": 0.15 },
  "scenes": [
    { "html": "canh-01.html", "narration": "Chào buổi sáng." },
    { "html": "canh-02.html", "narration": "Tin thứ nhất…", "seconds": 5 },
    { "html": "canh-03.html", "audio": "loi-doc-03.mp3" }
  ]
}
\`\`\`

- Đường dẫn tính từ thư mục chứa video.json. Video dọc (Shorts): 1080 × 1920.
- \`narration\`: lời đọc, cũng là phụ đề. Cảnh tự dài theo lời đọc; \`seconds\` là thời lượng tối thiểu.
- \`audio\`: file tiếng có sẵn thay cho giọng máy. \`music\`: bỏ đi nếu dự án không có sẵn file nhạc.
- Script báo không có giọng đọc: video vẫn có phụ đề. Ghi rõ điều đó trong báo cáo.

## Viết một cảnh

- Trang vừa khít khung hình, không cuộn: \`body { margin: 0; height: 100vh; overflow: hidden }\`. Dùng đơn vị vw/vh/vmin.
- Chuyển động chỉ bằng CSS animation (\`@keyframes\`, luôn có \`both\`), hoặc hàm \`window.renderFrame = (giay) => { … }\` vẽ đúng thời điểm được cho. Không dùng setTimeout, requestAnimationFrame, transition, video hay GIF: chúng không chạy khi dựng.
- Chữ tối thiểu 4vmin, tương phản cao, mỗi cảnh một ý. Chừa 18% phía dưới cho phụ đề.
- Khi dựng không có mạng: ảnh, font phải là file trong dự án. Vẽ minh hoạ bằng CSS hoặc SVG nếu không có ảnh.
- Chỉ dùng ảnh và nhạc có sẵn trong dự án hoặc được giao; không tải về thứ không rõ bản quyền.
- Không giả làm người thật, không dựng cảnh như tin thật khi không phải.

## Lỗi thường gặp

- "Máy chưa có ffmpeg / Chrome": dừng lại và báo người dùng cài, không tự cài.
- "không tải được …": trang trỏ tới file không có hoặc địa chỉ mạng.`,
};
