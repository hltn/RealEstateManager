/**
 * Chế độ chăm sóc theo workflow của một khách (tài liệu 03, mục 3.1 và 3.3). Hàm thuần, không đụng DB.
 */
import { WorkflowEffectiveMode } from './workflow.constants';

/** Cấu hình theo dõi trên khách. Khách cũ không có trường này, nên người đọc luôn đi qua `normalizeAgentCare`. */
export interface AgentCareState {
  enabled: boolean;
  workflowId: string | null;
  version: number | null;
  autoSend: boolean;
}

export const DEFAULT_AGENT_CARE: Readonly<AgentCareState> = Object.freeze({
  enabled: false,
  workflowId: null,
  version: null,
  autoSend: false,
});

/**
 * Cờ "tính năng tự gửi khả dụng". Chỗ DUY NHẤT cần đổi khi có kết nối Zalo (kế hoạch W13): thay thân hàm bằng
 * "có kết nối" là chế độ `AUTO` và `delivery: SENT_BY_AGENT` tự mở. Đọc env mỗi lần gọi (không cache) để bật/tắt
 * không cần khởi động lại và test đổi được cờ. Mặc định tắt: chế độ hiệu lực luôn là `NOTIFY`.
 */
export const isAutoCareAvailable = (): boolean =>
  process.env.AGENT_AUTO_CARE_AVAILABLE === 'true';

/** Chuẩn hóa `agentCare` đọc từ Mongo (có thể thiếu hoặc `ObjectId`) về dạng thuần có mặc định. */
export const normalizeAgentCare = (
  raw:
    | {
        enabled?: boolean;
        workflowId?: { toString(): string } | null;
        version?: number | null;
        autoSend?: boolean;
      }
    | null
    | undefined,
): AgentCareState => ({
  enabled: raw?.enabled === true,
  workflowId: raw?.workflowId ? String(raw.workflowId) : null,
  version: raw?.version ?? null,
  autoSend: raw?.autoSend === true,
});

/** `agentCare` trả cho client: trạng thái chuẩn hóa kèm TÊN workflow (null khi chưa gán hoặc không tra được tên). */
export const toAgentCareResponse = (
  raw: Parameters<typeof normalizeAgentCare>[0],
  workflowNames?: ReadonlyMap<string, string>,
): AgentCareState & { workflowName: string | null } => {
  const care = normalizeAgentCare(raw);
  return {
    ...care,
    workflowName: care.workflowId
      ? (workflowNames?.get(care.workflowId) ?? null)
      : null,
  };
};

/**
 * Chế độ hiệu lực, tính MỖI request (không lưu): `AUTO` chỉ khi khách đang theo dõi VÀ (`autoSend` của khách HOẶC
 * `agentAutoCare` của người chăm chính) VÀ cờ khả dụng bật. Chỉ phụ thuộc khách và người chăm chính, không phụ thuộc
 * token gọi.
 */
export const computeEffectiveMode = (
  care: Pick<AgentCareState, 'enabled' | 'autoSend'>,
  isPrimaryAutoCare: boolean,
): WorkflowEffectiveMode =>
  care.enabled && (care.autoSend || isPrimaryAutoCare) && isAutoCareAvailable()
    ? WorkflowEffectiveMode.AUTO
    : WorkflowEffectiveMode.NOTIFY;
