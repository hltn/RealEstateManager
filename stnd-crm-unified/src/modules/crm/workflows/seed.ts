/**
 * [Prototype] Dữ liệu mẫu workflow chăm sóc (spec 03, bước U0): workflow Simona của Thảo (v1 + v2 đã công bố), một bản nháp để xem trước,
 * một workflow của Tuấn (để thấy "riêng tư theo chủ"), cùng tiến độ/nhật ký AGENT_NOTICE/thông báo của các khách mẫu CUST-019..CUST-026.
 *
 * Tiến độ KHÔNG gõ tay từng dòng: mỗi khách khai báo danh sách bước, rồi đi qua `engine.advance` trên đồ thị thật. Nhờ vậy seed luôn đúng
 * với cạnh/mã điều kiện của file Simona; nếu ai sửa file mẫu làm đứt một cạnh, seed ném lỗi ngay (test seed sẽ đỏ) thay vì sinh dữ liệu sai.
 * Mọi thời điểm dựng tương đối theo `now` qua hàm `at` do `mockData` truyền vào.
 */
import type { CareLog, StoredNotification } from '@crm/types/crm';
import simonaRaw from '../../../../public/samples/care-workflow-simona.json?raw';
import { advance } from './engine';
import { sha256Hex } from './sha256';
import type {
  CareWorkflow,
  CareWorkflowFile,
  CareWorkflowVersion,
  CustomerAgentCare,
  CustomerWorkflowProgress,
  ProgressEndedReason,
  VisitedDelivery,
  VisitedEntry,
  VisitedKind,
  WorkflowEdgeInput,
  WorkflowNodeInput,
} from './types';
import { buildWorkflowWarnings, normalizeWorkflowGraph } from './validateWorkflowFile';

type AtFn = (dayOffset: number, time: string) => string;

/** Id cố định để test và các màn sau tham chiếu được. */
export const SEED_WORKFLOW_IDS = { simona: 'WFL-001', draft: 'WFL-002', tuan: 'WFL-003' } as const;
export const SEED_WORKFLOW_CUSTOMER_IDS = {
  notWatched: 'CUST-019',
  early: 'CUST-020',
  atMeeting: 'CUST-021',
  runningOldVersion: 'CUST-022',
  viewedByManager: 'CUST-023',
  replaced: 'CUST-024',
  disabled: 'CUST-025',
  finished: 'CUST-026',
} as const;

const OWNER_ID = 'thao';
const TOKEN_NAME = 'Agent Simona (Thảo)';

// ---------------------------------------------------------------------------
// Đồ thị
// ---------------------------------------------------------------------------

/** File Simona gốc, parse một lần (hàm dựng seed chạy mỗi lần khởi động và trong từng test). */
let simonaFileCache: CareWorkflowFile | null = null;
const simonaFile = (): CareWorkflowFile => (simonaFileCache ??= JSON.parse(simonaRaw) as CareWorkflowFile);

/**
 * v1 = Simona KHÔNG có nhánh "khách đọc mà không trả lời" (nút N64 trở đi, gồm nhánh `th3*` trong file gốc): đó là phần bản v2 bổ sung, nhờ đó "có bản mới" có nội dung thật để so.
 * Lọc cả cạnh chạm tới nút bị bỏ để đồ thị vẫn hợp lệ.
 */
const SIMONA_V2_FIRST_NODE_NUMBER = 64;
const isSimonaV2OnlyNode = (code: string): boolean => Number(code.slice(1)) >= SIMONA_V2_FIRST_NODE_NUMBER;
const simonaV1File = (): CareWorkflowFile => {
  const file = simonaFile();
  return {
    ...file,
    nodes: file.nodes.filter((node) => !isSimonaV2OnlyNode(node.code)),
    edges: file.edges.filter((edge) => !isSimonaV2OnlyNode(edge.from) && !isSimonaV2OnlyNode(edge.to)),
  };
};

const node = (code: string, title: string, kind: WorkflowNodeInput['kind'], extra: Partial<WorkflowNodeInput> = {}): WorkflowNodeInput => ({ code, title, kind, ...extra });
const edge = (from: string, to: string, label: string, code: string): WorkflowEdgeInput => ({ from, to, label, condition: { code, text: label } });

/** Workflow nháp nhỏ (có vòng "gọi lại") để màn xem trước có chỗ thử. */
const draftFile = (): CareWorkflowFile => ({
  schemaVersion: 1,
  name: 'Chăm sóc khách xem nhà mẫu (bản nháp)',
  description: 'Bản nháp để thử xem trước: khách quan tâm dự án, cần hẹn xem nhà mẫu. Chưa công bố nên chưa gắn cho khách được.',
  startNode: 'N01',
  nodes: [
    node('N01', 'Nhận khách từ quảng cáo', 'TASK', { steps: ['Kiểm tra số điện thoại và nguồn khách.'], dayOffset: 0 }),
    node('N02', 'Gọi lần 1', 'CALL', {
      goal: 'Làm quen và hỏi nhu cầu, hẹn lịch xem nhà mẫu.',
      steps: ['Chào, giới thiệu ngắn.', 'Hỏi nhu cầu ở hay đầu tư.', 'Đề xuất lịch xem nhà mẫu.'],
      templates: [{ code: 'M1', title: 'Tin sau cuộc gọi', text: 'Em chào {ten_khach}, em là {ten_nhan_vien} ở STND. Em gửi anh/chị thông tin dự án như vừa trao đổi ạ.', placeholders: ['ten_khach', 'ten_nhan_vien'] }],
      situations: ['Khách bận: hỏi giờ rảnh rồi gọi lại.'],
      dayOffset: 0,
    }),
    node('N03', 'Chờ một ngày', 'REST', { dayOffset: 1 }),
    node('N04', 'Hẹn xem nhà mẫu', 'MEETING', { goal: 'Dẫn khách xem căn mẫu.', notes: 'Xác nhận lại lịch trước 1 ngày.', dayOffset: 3 }),
    node('N05', 'Khách đã xem nhà mẫu', 'GOAL'),
    node('N06', 'Khách từ chối', 'END'),
  ],
  edges: [
    edge('N01', 'N02', 'Bắt đầu gọi', 'N01#goi'),
    edge('N02', 'N04', 'Khách đồng ý xem nhà', 'N02#dongy'),
    edge('N02', 'N03', 'Khách không nghe máy', 'N02#khongnghe'),
    edge('N02', 'N06', 'Khách từ chối', 'N02#tuchoi'),
    edge('N03', 'N02', 'Gọi lại', 'N03#goilai'),
    edge('N04', 'N05', 'Khách đến xem', 'N04#den'),
    edge('N04', 'N03', 'Khách hủy lịch', 'N04#huy'),
  ],
});

/** Workflow của Tuấn: chỉ để chứng minh người khác (kể cả Thảo, Quản trị) không thấy workflow này. */
const tuanFile = (): CareWorkflowFile => ({
  schemaVersion: 1,
  name: 'Nhắc lịch xem nhà (Tuấn)',
  description: 'Quy trình ngắn của riêng Tuấn.',
  startNode: 'N01',
  nodes: [node('N01', 'Nhận khách', 'TASK'), node('N02', 'Nhắc lịch xem nhà', 'CALL', { steps: ['Gọi nhắc lịch trước 1 ngày.'] }), node('N03', 'Khách đã đến', 'GOAL')],
  edges: [edge('N01', 'N02', 'Bắt đầu', 'N01#nhac'), edge('N02', 'N03', 'Khách xác nhận', 'N02#xong')],
});

const toVersion = (id: string, workflowId: string, version: number, file: CareWorkflowFile, status: 'DRAFT' | 'PUBLISHED', createdAt: string, publishedAt: string | null): CareWorkflowVersion => {
  const graph = normalizeWorkflowGraph(file);
  return { id, workflowId, version, status, ...graph, warnings: buildWorkflowWarnings(graph), createdAt, publishedAt };
};

// ---------------------------------------------------------------------------
// Tiến độ của khách
// ---------------------------------------------------------------------------

interface StepSpec {
  to: string;
  delivery: VisitedDelivery;
  /** Mặc định suy từ nút/cách gửi: nút MEETING -> APPOINTMENT, agent gửi -> CARE_MESSAGE, còn lại REMINDER. */
  kind?: VisitedKind;
  text?: string;
}

interface ProgressPlan {
  id: string;
  customerId: string;
  version: 1 | 2;
  /** Ngày bắt đầu (số ngày so với hôm nay, âm = quá khứ). */
  startDay: number;
  stepMinutes: number;
  steps: StepSpec[];
  ended?: { reason: ProgressEndedReason; day: number };
}

/** Bước nhắn khách: v1 chỉ ở chế độ NOTIFY (agent nhắc nhân viên nhắn), nên delivery luôn là NOTIFIED. */
const sent = (to: string, text: string): StepSpec => ({ to, kind: 'CARE_MESSAGE', delivery: 'NOTIFIED', text });
const notify = (to: string, text?: string): StepSpec => ({ to, delivery: 'NOTIFIED', ...(text ? { text } : {}) });
const rest = (to: string): StepSpec => ({ to, delivery: 'NONE' });

/** Gọi lần 1 mà khách không nghe máy -> rẽ sang chuỗi gọi lại `b1*`. */
const NO_ANSWER: StepSpec = notify('N03', 'Gọi lần 1: khách không nghe máy.');

/** Chuỗi bước chung: kết bạn -> gọi lần 1 (có nghe) -> 4 bước kịch bản gọi -> phân loại -> vào lộ trình. */
const HEAD: StepSpec[] = [
  sent('N02', 'Kính chào anh/chị, em là Thảo - chuyên viên tư vấn dự án Simona Heights Quy Nhơn. Em xin phép kết bạn để gửi anh/chị thông tin cho thuê và dòng tiền của dự án ạ.'),
  notify('N03', 'Gọi lần 1: khách nghe máy.'),
  notify('N05'),
  notify('N07'),
  notify('N09'),
  notify('N11'),
  notify('N13'),
  notify('N15', 'Phân loại: khách nóng ấm, vào lộ trình.'),
  notify('N17'),
];

/** Lộ trình 8 ngày: tin nhắn mỗi ngày + ngày nghỉ, kết thúc ở cuộc gặp G2. */
const TRACK_TO_MEETING: StepSpec[] = [
  sent('N21', 'Em cảm ơn anh/chị đã chia sẻ. Em gửi anh/chị bảng tính vốn ban đầu và dòng tiền cho thuê của một căn 1PN để mình xem trước ạ.'),
  sent('N26', 'Em gửi thêm hình ảnh cho thuê thực tế quanh khu vực và mức giá thuê hiện tại để anh/chị so sánh ạ.'),
  notify('N35', 'Gọi lại hỏi ý kiến sau khi khách xem bảng tính.'),
  sent('N38', 'Em gửi anh/chị bảng pháp lý và tiến độ bàn giao của dự án để anh/chị yên tâm ạ.'),
  rest('N41'),
  sent('N44', 'Chính sách tháng này có ưu đãi thanh toán sớm, em gửi chi tiết để anh/chị cân nhắc ạ.'),
  rest('N47'),
  sent('N49', 'Em muốn mời anh/chị ghé xem căn mẫu cuối tuần này, anh/chị rảnh khung giờ nào để em giữ lịch ạ?'),
  notify('N51', 'Hẹn gặp trực tiếp: chuẩn bị bảng tính 3 căn phù hợp.'),
];

const PLANS: ProgressPlan[] = [
  // CUST-020: mới vào, đang ở giữa bài gọi.
  { id: 'WFP-001', customerId: SEED_WORKFLOW_CUSTOMER_IDS.early, version: 2, startDay: -1, stepMinutes: 25, steps: HEAD.slice(0, 5) },
  // CUST-021: đi hết lộ trình tới cuộc gặp (MEETING, APPOINTMENT chờ khách).
  { id: 'WFP-002', customerId: SEED_WORKFLOW_CUSTOMER_IDS.atMeeting, version: 2, startDay: -6, stepMinutes: 5 * 60, steps: [...HEAD, ...TRACK_TO_MEETING] },
  // CUST-022: còn chạy bản v1 trong khi v2 đã công bố -> hiện "có bản mới".
  { id: 'WFP-003', customerId: SEED_WORKFLOW_CUSTOMER_IDS.runningOldVersion, version: 1, startDay: -4, stepMinutes: 14 * 60, steps: [HEAD[0], NO_ANSWER, notify('N04'), notify('N06'), notify('N08'), notify('N10')] },
  // CUST-023: Hạnh (Quản lý nhóm) chỉ xem; khách đọc tin mà không trả lời nên đi nhánh th3 của v2.
  { id: 'WFP-004', customerId: SEED_WORKFLOW_CUSTOMER_IDS.viewedByManager, version: 2, startDay: -5, stepMinutes: 8 * 60, steps: [...HEAD, notify('N24'), notify('N64'), notify('N65'), notify('N66')] },
  // CUST-024: đã đổi từ v1 sang v2 -> dòng v1 đóng (REPLACED), dòng v2 mới mở lại từ đầu.
  { id: 'WFP-005', customerId: SEED_WORKFLOW_CUSTOMER_IDS.replaced, version: 1, startDay: -4, stepMinutes: 40, steps: HEAD.slice(0, 4), ended: { reason: 'REPLACED', day: -2 } },
  { id: 'WFP-006', customerId: SEED_WORKFLOW_CUSTOMER_IDS.replaced, version: 2, startDay: -2, stepMinutes: 30, steps: HEAD.slice(0, 1) },
  // CUST-025: đã tắt theo dõi (vẫn nhớ workflow đã chọn) -> dòng đóng DISABLED.
  { id: 'WFP-007', customerId: SEED_WORKFLOW_CUSTOMER_IDS.disabled, version: 2, startDay: -5, stepMinutes: 60, steps: [HEAD[0], NO_ANSWER, notify('N04')], ended: { reason: 'DISABLED', day: -3 } },
  // CUST-026: đã tới mục tiêu (xem nhà) -> tiến độ 100%.
  {
    id: 'WFP-008',
    customerId: SEED_WORKFLOW_CUSTOMER_IDS.finished,
    version: 2,
    startDay: -9,
    stepMinutes: 6 * 60,
    steps: [...HEAD, { to: 'N23', delivery: 'NOTIFIED', text: 'Hẹn xem nhà cuối tuần, chuẩn bị 2 căn phù hợp.' }, { to: 'N29', delivery: 'NOTIFIED', kind: 'REMINDER', text: 'Khách đã đến xem nhà mẫu.' }],
  },
];

/** `agentCare` của từng khách mẫu (khách không có trong bảng = mặc định tắt). */
export const SEED_AGENT_CARE: Record<string, CustomerAgentCare> = {
  [SEED_WORKFLOW_CUSTOMER_IDS.early]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: false },
  // Bật "tự gửi" nhưng v1 chưa có kênh gửi thật -> effectiveMode vẫn NOTIFY (đúng tình huống màn cần giải thích).
  [SEED_WORKFLOW_CUSTOMER_IDS.atMeeting]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: true },
  [SEED_WORKFLOW_CUSTOMER_IDS.runningOldVersion]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 1, autoSend: false },
  [SEED_WORKFLOW_CUSTOMER_IDS.viewedByManager]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: false },
  [SEED_WORKFLOW_CUSTOMER_IDS.replaced]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: false },
  [SEED_WORKFLOW_CUSTOMER_IDS.disabled]: { enabled: false, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: false },
  [SEED_WORKFLOW_CUSTOMER_IDS.finished]: { enabled: true, workflowId: SEED_WORKFLOW_IDS.simona, version: 2, autoSend: false },
};

export interface WorkflowSeed {
  workflows: CareWorkflow[];
  workflowVersions: CareWorkflowVersion[];
  workflowProgress: CustomerWorkflowProgress[];
  /** Nhật ký `AGENT_NOTICE` ứng với các bước agent đã gửi. */
  careLogs: CareLog[];
}

const textOf = (step: StepSpec, title: string): string => {
  if (step.text) return step.text;
  if (step.delivery === 'NONE') return `Chờ theo lộ trình (${title}).`;
  return `Nhắc chăm sóc: ${title}.`;
};

/** Đi theo `plan` trên đồ thị `graph`; trả dòng tiến độ + nhật ký agent sinh ra. Ném lỗi nếu một cạnh không tồn tại. */
const runPlan = (plan: ProgressPlan, graph: CareWorkflowVersion, workflowId: string, at: AtFn, logCounter: { next: number }): { progress: CustomerWorkflowProgress; careLogs: CareLog[] } => {
  const startMs = Date.parse(at(plan.startDay, '09:00'));
  let progress: CustomerWorkflowProgress = {
    id: plan.id,
    customerId: plan.customerId,
    workflowId,
    version: plan.version,
    currentNode: graph.startNode,
    visited: [],
    startedAt: new Date(startMs).toISOString(),
    endedAt: null,
    endedReason: null,
  };
  const careLogs: CareLog[] = [];
  plan.steps.forEach((step, index) => {
    const target = graph.nodes.find((item) => item.code === step.to);
    const kind: VisitedKind = step.kind ?? (target?.kind === 'MEETING' ? 'APPOINTMENT' : 'REMINDER');
    const entryAt = new Date(startMs + (index + 1) * plan.stepMinutes * 60_000).toISOString();
    const text = textOf(step, target?.title ?? step.to);
    const result = advance(graph, progress, { toNode: step.to, kind, delivery: step.delivery, text, tokenName: TOKEN_NAME, ...(kind === 'CARE_MESSAGE' ? { scheduledAt: entryAt } : {}) }, entryAt);
    if (!result.ok) throw new Error(`Seed workflow ${plan.id}: không đi được ${progress.currentNode} -> ${step.to} (${result.reason}).`);
    let entry: VisitedEntry = result.progress.visited[result.progress.visited.length - 1];
    if (kind === 'CARE_MESSAGE') {
      const careLogId = `LOG-W${String(logCounter.next++).padStart(3, '0')}`;
      entry = { ...entry, careLogId };
      careLogs.push({
        id: careLogId,
        customerId: plan.customerId,
        authorId: OWNER_ID,
        authorName: 'Thảo',
        occurredAt: entryAt,
        content: `Agent nhắc nhân viên nhắn khách: ${text}`,
        contactChannel: 'ZALO',
        contactResultId: null,
        nextAction: null,
        source: 'AGENT_NOTICE',
        workflowRef: { workflowId, version: plan.version, nodeCode: step.to },
        createdAt: entryAt,
      });
    }
    progress = { ...progress, currentNode: step.to, visited: [...result.progress.visited.slice(0, -1), entry] };
  });
  if (plan.ended) progress = { ...progress, endedAt: at(plan.ended.day, '10:00'), endedReason: plan.ended.reason };
  return { progress, careLogs };
};

export const buildWorkflowSeed = (at: AtFn): WorkflowSeed => {
  const v1 = toVersion('WFV-001', SEED_WORKFLOW_IDS.simona, 1, simonaV1File(), 'PUBLISHED', at(-14, '09:00'), at(-14, '09:30'));
  const v2 = toVersion('WFV-002', SEED_WORKFLOW_IDS.simona, 2, simonaFile(), 'PUBLISHED', at(-8, '09:00'), at(-8, '09:30'));
  const sha = sha256Hex(simonaRaw);
  const simona: CareWorkflow = {
    id: SEED_WORKFLOW_IDS.simona,
    name: simonaFile().name,
    description: simonaFile().description ?? '',
    ownerId: OWNER_ID,
    status: 'ACTIVE',
    currentVersion: 2,
    source: { fileName: 'care-workflow-simona.json', sha256: sha },
    warnings: v2.warnings,
    createdAt: at(-14, '09:00'),
    updatedAt: at(-8, '09:30'),
  };

  const draftSource = draftFile();
  const draftVersion = toVersion('WFV-003', SEED_WORKFLOW_IDS.draft, 1, draftSource, 'DRAFT', at(-1, '15:00'), null);
  const draft: CareWorkflow = {
    id: SEED_WORKFLOW_IDS.draft,
    name: draftSource.name,
    description: draftSource.description ?? '',
    ownerId: OWNER_ID,
    status: 'DRAFT',
    currentVersion: 0,
    source: { fileName: 'care-workflow-xem-nha-mau.json', sha256: sha256Hex(JSON.stringify(draftSource)) },
    warnings: draftVersion.warnings,
    createdAt: at(-1, '15:00'),
    updatedAt: at(-1, '15:00'),
  };

  const tuanSource = tuanFile();
  const tuanVersion = toVersion('WFV-004', SEED_WORKFLOW_IDS.tuan, 1, tuanSource, 'PUBLISHED', at(-3, '10:00'), at(-3, '10:10'));
  const tuan: CareWorkflow = {
    id: SEED_WORKFLOW_IDS.tuan,
    name: tuanSource.name,
    description: tuanSource.description ?? '',
    ownerId: 'tuan',
    status: 'ACTIVE',
    currentVersion: 1,
    source: { fileName: 'nhac-lich-xem-nha.json', sha256: sha256Hex(JSON.stringify(tuanSource)) },
    warnings: tuanVersion.warnings,
    createdAt: at(-3, '10:00'),
    updatedAt: at(-3, '10:10'),
  };

  const graphs = { 1: v1, 2: v2 } as const;
  const logCounter = { next: 1 };
  const runs = PLANS.map((plan) => runPlan(plan, graphs[plan.version], SEED_WORKFLOW_IDS.simona, at, logCounter));
  return {
    workflows: [simona, draft, tuan],
    workflowVersions: [v1, v2, draftVersion, tuanVersion],
    workflowProgress: runs.map((run) => run.progress),
    careLogs: runs.flatMap((run) => run.careLogs),
  };
};

/** Tên token mà các lịch hẹn mẫu do AI tạo hiển thị (cùng token với nhật ký AGENT_NOTICE của seed). */
export const SEED_AGENT_TOKEN_NAME = TOKEN_NAME;

/**
 * Thông báo `WORKFLOW_NOTICE` mẫu (spec 03 mục 3.7): "đã đến giờ nhắn" (giờ nhắn khách trong quá khứ) và "hẹn giờ" (tương lai).
 * Gửi tới TOÀN BỘ người chăm sóc khách: Thảo (chính) và Tuấn (phụ) của CUST-020, Thảo và Trang (phụ) của CUST-023, cộng Hạnh (Quản lý nhóm) cho CUST-023.
 * Giờ nhắn dựng tương đối theo ngày nên "quá khứ/tương lai" luôn đúng dù xem vào ngày nào.
 */
export const buildWorkflowSeedNotifications = (at: AtFn, customerName: (customerId: string) => string): StoredNotification[] => {
  interface NoticeSeed {
    id: string;
    userIds: string[];
    customerId: string;
    nodeCode: string;
    version: number;
    scheduledAt: string;
    text: string;
    createdAt: string;
    isRead?: boolean;
  }
  const seeds: NoticeSeed[] = [
    // Đã đến giờ nhắn (khách ở nút Hẹn gặp trực tiếp, chuẩn bị gặp).
    { id: 'NTF-WF-001', userIds: [OWNER_ID], customerId: SEED_WORKFLOW_CUSTOMER_IDS.atMeeting, nodeCode: 'N51', version: 2, scheduledAt: at(-1, '16:00'), createdAt: at(-1, '16:00'), text: 'Hẹn gặp trực tiếp: chuẩn bị bảng tính 3 căn phù hợp.' },
    { id: 'NTF-WF-002', userIds: [OWNER_ID], customerId: SEED_WORKFLOW_CUSTOMER_IDS.viewedByManager, nodeCode: 'N66', version: 2, scheduledAt: at(-1, '09:30'), createdAt: at(-1, '09:30'), isRead: true, text: 'Nhắc chăm sóc: nhắc lần 3 sau khi khách đã đọc tin.' },
    // CUST-020: người chăm chính (Thảo) và người chăm phụ (Tuấn) cùng nhận một thông báo đã đến giờ và một thông báo hẹn giờ.
    ...[OWNER_ID, 'tuan'].flatMap((userId, index): NoticeSeed[] => [
      {
        id: `NTF-WF-01${index}`,
        userIds: [userId],
        customerId: SEED_WORKFLOW_CUSTOMER_IDS.early,
        nodeCode: 'N09',
        version: 2,
        scheduledAt: at(-1, '17:00'),
        createdAt: at(-1, '17:00'),
        text: 'Để em tính phương án sát nhất, anh/chị chia sẻ thêm giúp em: một khoản đầu tư như thế nào thì anh/chị thấy phù hợp, và dự kiến giữ trong bao lâu ạ?',
      },
      {
        id: `NTF-WF-02${index}`,
        userIds: [userId],
        customerId: SEED_WORKFLOW_CUSTOMER_IDS.early,
        nodeCode: 'N11',
        version: 2,
        scheduledAt: at(1, '09:00'),
        createdAt: at(-1, '17:05'),
        text: 'Với mục tiêu cho thuê, em gửi anh/chị 3 điểm đáng chú ý của căn bàn giao full nội thất qua Zalo để mình xem trước khi gọi ạ.',
      },
    ]),
    // CUST-023: Trang (chăm phụ) và Hạnh (Quản lý nhóm) cũng nhận.
    { id: 'NTF-WF-030', userIds: ['trang', 'hanh'], customerId: SEED_WORKFLOW_CUSTOMER_IDS.viewedByManager, nodeCode: 'N66', version: 2, scheduledAt: at(-1, '09:30'), createdAt: at(-1, '09:30'), text: 'Chao anh/chi, em la du an Simona Heights Quy Nhon. Em co bang tinh dau tu can ho 1PN, anh/chi cho em xin gio tien goi nhe.' },
    { id: 'NTF-WF-031', userIds: [OWNER_ID, 'trang', 'hanh'], customerId: SEED_WORKFLOW_CUSTOMER_IDS.viewedByManager, nodeCode: 'N67', version: 2, scheduledAt: at(2, '10:30'), createdAt: at(-1, '09:35'), text: 'Dạ em chào anh/chị, em bên Simona Heights Quy Nhơn. Em có một phương án đầu tư vừa cập nhật, em xin gọi anh/chị 5 phút cuối tuần ạ.' },
  ];
  return seeds.flatMap((seed) =>
    seed.userIds.map((userId): StoredNotification => {
      const name = customerName(seed.customerId);
      return {
        // Một thông báo gửi nhiều người: id gắn thêm người nhận để không trùng.
        id: seed.userIds.length > 1 ? `${seed.id}-${userId}` : seed.id,
        userId,
        type: 'WORKFLOW_NOTICE',
        title: 'Agent nhắc nhắn khách theo workflow',
        body: `${name}: ${seed.text}`,
        deepLink: `/crm/customers/${seed.customerId}`,
        customerId: seed.customerId,
        priority: 'NORMAL',
        isRead: seed.isRead ?? false,
        createdAt: seed.createdAt,
        workflowNotice: { customerName: name, nodeCode: seed.nodeCode, version: seed.version, scheduledAt: seed.scheduledAt, text: seed.text },
      };
    }),
  );
};
