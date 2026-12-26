/** A kind of step the AI may use in a flow. */
export interface CatalogNode {
  type: string;
  typeVersion: number;
  label: string;
  /** What it is for, and what the example does not show. */
  purpose: string;
  isTrigger: boolean;
  outputs: number;
  inputs: number;
  /** Runs code, calls any address, or can be started from outside: the user reads it first. */
  needsReview: boolean;
  /** The account the user attaches in n8n; null: works without one. */
  credentialLabel: string | null;
  exampleParameters: Record<string, unknown>;
}

const step = (
  name: string,
  typeVersion: number,
  label: string,
  purpose: string,
  exampleParameters: Record<string, unknown>,
  special: Partial<CatalogNode> = {},
): CatalogNode => ({
  type: `n8n-nodes-base.${name}`,
  typeVersion,
  label,
  purpose,
  isTrigger: false,
  outputs: 1,
  inputs: 1,
  needsReview: false,
  credentialLabel: null,
  exampleParameters,
  ...special,
});

/** Left empty: the user picks it from a list in n8n, which refuses to turn the flow on before. */
const pickedInN8n = { __rl: true, mode: 'list', value: '' };
const equals = (leftValue: string, rightValue: string) => ({
  options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  conditions: [
    { id: 'c1', leftValue, rightValue, operator: { type: 'string', operation: 'equals' } },
  ],
  combinator: 'and',
});

/**
 * Every kind of step a drafted flow may contain; nothing else is accepted. Steps that run commands
 * or touch files of the n8n server are left out on purpose. `scripts/record-n8n-api.mjs
 * --check-catalog` turns each example on in a real n8n: run it after changing this list.
 */
export const N8N_NODE_CATALOG: readonly CatalogNode[] = [
  step(
    'scheduleTrigger',
    1.2,
    'Hẹn giờ',
    'Bắt đầu theo giờ. interval.field: "minutes" (minutesInterval), "hours" (hoursInterval), "days" (triggerAtHour, triggerAtMinute), "weeks" (thêm triggerAtDay: [1..6, 0 là Chủ nhật]), "cronExpression" (expression).',
    { rule: { interval: [{ field: 'days', triggerAtHour: 8, triggerAtMinute: 0 }] } },
    { isTrigger: true },
  ),
  step(
    'webhook',
    2,
    'Webhook',
    'Bắt đầu khi dịch vụ khác gọi vào. Chỉ dùng khi người dùng yêu cầu.',
    { httpMethod: 'POST', path: 'ten-duong-dan', options: {} },
    { isTrigger: true, needsReview: true },
  ),
  step(
    'gmailTrigger',
    1.2,
    'Có email mới (Gmail)',
    'Bắt đầu khi có email mới.',
    { pollTimes: { item: [{ mode: 'everyMinute' }] }, simple: true, filters: {}, options: {} },
    { isTrigger: true, credentialLabel: 'Gmail' },
  ),
  step('set', 3.4, 'Đặt trường', 'Tạo hoặc đổi các trường của mỗi mục.', {
    mode: 'manual',
    assignments: {
      assignments: [{ id: 'a1', name: 'tieu_de', value: '={{ $json.title }}', type: 'string' }],
    },
    options: {},
  }),
  step(
    'if',
    2.2,
    'Nếu',
    'Rẽ hai nhánh: output 0 là đúng, output 1 là sai.',
    { conditions: equals('={{ $json.trang_thai }}', 'mới'), options: {} },
    { outputs: 2 },
  ),
  step(
    'switch',
    3.2,
    'Chọn nhánh',
    'Rẽ nhiều nhánh theo luật (chỉ dùng mode "rules"): luật thứ n đi ra output n, tính từ 0.',
    {
      mode: 'rules',
      rules: {
        values: [
          { conditions: equals('={{ $json.loai }}', 'gấp') },
          { conditions: equals('={{ $json.loai }}', 'thường') },
        ],
      },
      options: {},
    },
    { outputs: 10 },
  ),
  step(
    'merge',
    3,
    'Gộp nhánh',
    'Gộp hai nhánh: dây vào input 0 và input 1.',
    { mode: 'append' },
    { inputs: 2 },
  ),
  step(
    'splitInBatches',
    3,
    'Lặp',
    'Lặp từng nhóm mục: output 1 là thân vòng lặp (bước cuối của thân nối về lại bước này), output 0 là khi xong.',
    { batchSize: 1, options: {} },
    { outputs: 2 },
  ),
  step('aggregate', 1, 'Gom thành một mục', 'Gom mọi mục thành một mục chứa danh sách.', {
    aggregate: 'aggregateAllItemData',
    destinationFieldName: 'danh_sach',
    options: {},
  }),
  step('filter', 2.2, 'Lọc', 'Chỉ giữ các mục thoả điều kiện.', {
    conditions: equals('={{ $json.trang_thai }}', 'mới'),
    options: {},
  }),
  step('splitOut', 1, 'Tách danh sách', 'Tách một trường danh sách thành nhiều mục.', {
    fieldToSplitOut: 'danh_sach',
    options: {},
  }),
  step('limit', 1, 'Giới hạn số mục', 'Chỉ giữ vài mục đầu.', { maxItems: 5 }),
  step(
    'removeDuplicates',
    2,
    'Bỏ mục đã gặp',
    'Bỏ các mục đã xử lý ở những lần chạy trước, theo một giá trị duy nhất.',
    {
      operation: 'removeItemsSeenInPreviousExecutions',
      logic: 'removeItemsWithAlreadySeenKeyValues',
      dedupeValue: '={{ $json.link }}',
      options: {},
    },
  ),
  step(
    'code',
    2,
    'Chạy mã JavaScript',
    'Chỉ dùng khi các bước khác không làm được.',
    { jsCode: 'return $input.all();' },
    { needsReview: true },
  ),
  step(
    'httpRequest',
    4.2,
    'Gọi API (HTTP)',
    'Gọi một API bất kỳ. Không đặt token vào tham số: người dùng chọn tài khoản trong n8n.',
    { method: 'GET', url: 'https://example.com/api', options: {} },
    { needsReview: true },
  ),
  step('rssFeedRead', 1.1, 'Đọc RSS', 'Mỗi bài là một mục: title, link, contentSnippet, isoDate.', {
    url: 'https://example.com/rss',
    options: {},
  }),
  step(
    'gmail',
    2.1,
    'Gmail: gửi email',
    'Gửi email.',
    {
      resource: 'message',
      operation: 'send',
      sendTo: 'ĐIỀN_EMAIL@example.com',
      subject: 'Tiêu đề',
      emailType: 'text',
      message: '={{ $json.noi_dung }}',
      options: {},
    },
    { credentialLabel: 'Gmail' },
  ),
  step(
    'googleSheets',
    4.5,
    'Google Sheets',
    'Đọc dòng (operation "read") hoặc thêm dòng (operation "append", thêm columns: {"mappingMode":"autoMapInputData","value":{},"matchingColumns":[],"schema":[]}).',
    {
      resource: 'sheet',
      operation: 'read',
      documentId: pickedInN8n,
      sheetName: { __rl: true, mode: 'name', value: 'Sheet1' },
      options: {},
    },
    { credentialLabel: 'Google Sheets' },
  ),
  step(
    'googleDrive',
    3,
    'Google Drive: tìm file',
    'Tìm file và thư mục theo tên.',
    {
      resource: 'fileFolder',
      operation: 'search',
      queryString: 'báo cáo',
      limit: 10,
      filter: {},
      options: {},
    },
    { credentialLabel: 'Google Drive' },
  ),
  step(
    'telegram',
    1.2,
    'Telegram: gửi tin',
    'Gửi tin nhắn vào một cuộc trò chuyện.',
    {
      resource: 'message',
      operation: 'sendMessage',
      chatId: 'ĐIỀN_CHAT_ID',
      text: '={{ $json.noi_dung }}',
      additionalFields: { appendAttribution: false },
    },
    { credentialLabel: 'Telegram' },
  ),
  step(
    'slack',
    2.2,
    'Slack: gửi tin',
    'Gửi tin vào một kênh.',
    {
      resource: 'message',
      operation: 'post',
      select: 'channel',
      channelId: pickedInN8n,
      text: '={{ $json.noi_dung }}',
      otherOptions: {},
    },
    { credentialLabel: 'Slack' },
  ),
  step(
    'discord',
    2,
    'Discord: gửi tin',
    'Gửi tin qua webhook của một kênh.',
    { authentication: 'webhook', content: '={{ $json.noi_dung }}', options: {} },
    { credentialLabel: 'Discord' },
  ),
  step(
    'facebookGraphApi',
    1,
    'Facebook',
    'Gọi Facebook Graph API, vd. đăng bài lên trang: node là ID trang, edge là "feed".',
    {
      hostUrl: 'graph.facebook.com',
      httpRequestMethod: 'POST',
      graphApiVersion: 'v20.0',
      node: 'ĐIỀN_ID_TRANG',
      edge: 'feed',
      options: {
        queryParameters: { parameter: [{ name: 'message', value: '={{ $json.noi_dung }}' }] },
      },
    },
    { needsReview: true, credentialLabel: 'Facebook' },
  ),
  step(
    'emailSend',
    2.1,
    'Gửi email (SMTP)',
    'Gửi email qua máy chủ SMTP.',
    {
      operation: 'send',
      fromEmail: 'ĐIỀN_NGƯỜI_GỬI@example.com',
      toEmail: 'ĐIỀN_NGƯỜI_NHẬN@example.com',
      subject: 'Tiêu đề',
      emailFormat: 'text',
      text: '={{ $json.noi_dung }}',
      options: {},
    },
    { credentialLabel: 'SMTP' },
  ),
  step(
    'notion',
    2.2,
    'Notion: tạo trang',
    'Tạo trang trong một cơ sở dữ liệu Notion.',
    {
      resource: 'databasePage',
      operation: 'create',
      databaseId: pickedInN8n,
      title: '={{ $json.tieu_de }}',
      options: {},
    },
    { credentialLabel: 'Notion' },
  ),
];

/** Not a node of n8n: buildHandoverNodes writes it as two that are. */
export const AITEAM_STEP: CatalogNode = {
  type: 'aiteam.step',
  typeVersion: 1,
  label: 'Giao cho aiteam',
  purpose:
    "Phòng ban hoặc AI của người dùng làm phần cần suy nghĩ: phân loại, viết, tóm tắt, dịch. step: id của bước có sẵn, hoặc mô tả bước mới; input: biểu thức chọn dữ liệu cần giao. Mỗi lượt chỉ nhận MỘT mục: nhiều mục thì Lặp với batchSize 1, hoặc Gom thành một mục trước. Bước sau đọc kết quả ở $json.body: ok (true/false), text (chữ), data (các trường); các trường của mục trước đó phải lấy lại bằng $('Tên bước').item.json.",
  isTrigger: false,
  outputs: 1,
  inputs: 1,
  needsReview: false,
  credentialLabel: null,
  exampleParameters: {
    step: {
      name: 'Phân loại email',
      instructions: 'Đọc email và chọn đúng một nhóm: hỏi giá, khiếu nại, khác.',
      result: {
        kind: 'json',
        fields: [{ name: 'nhom', type: 'text', required: true, description: 'Tên nhóm' }],
      },
    },
    input: '={{ $json.text }}',
  },
};
