/**
 * [Prototype] Tự nạp lại phần dữ liệu mẫu workflow khi bộ mẫu trong mã nguồn đổi.
 *
 * Vì sao cần: dữ liệu CRM mẫu nằm trong localStorage và cố ý không bị ghi đè, nên khi đổi file mẫu (đổi mã nút, thêm nhánh...) người xem
 * vẫn thấy dữ liệu cũ cho tới khi bấm "Đặt lại dữ liệu mẫu". Ở đây ta so "dấu vân tay" của bộ mẫu hiện tại với dấu vân tay đã ghi lần trước;
 * lệch thì chỉ thay phần mẫu của workflow, giữ nguyên khách/nhật ký/lịch hẹn và mọi workflow người dùng tự tải lên.
 *
 * Dấu vân tay tính từ chính dữ liệu mẫu (không phải số phiên bản gõ tay) nên không thể quên tăng số khi sửa file mẫu.
 */
import { buildSeedNotifications, WORKFLOW_SEED_CUSTOMER_NAMES } from '@crm/data/mockData';
import { addDaysToDateKey, getVnTodayKey, vnDateTimeToIso } from '@crm/lib/dateTime';
import { sha256Hex } from '@crm/workflows/sha256';
import { buildWorkflowSeed, buildWorkflowSeedNotifications, SEED_AGENT_CARE, SEED_WORKFLOW_IDS } from '@crm/workflows/seed';
import type { CrmDataState } from './crmReducer';

export const WORKFLOW_SEED_REV_KEY = 'stnd_crm_proto_workflow_seed_rev';

const SEED_WORKFLOW_ID_SET = new Set<string>(Object.values(SEED_WORKFLOW_IDS));
/** Tiền tố id của nhật ký AGENT_NOTICE và thông báo WORKFLOW_NOTICE do seed sinh (xem `seed.ts`). */
const SEED_CARE_LOG_PREFIX = 'LOG-W';
const SEED_NOTICE_PREFIX = 'NTF-WF-';

/** Mốc cố định để dấu vân tay không đổi theo ngày (mọi thời điểm của seed là tương đối theo `at`). */
const FIXED_DAY = '2026-01-15';
const fixedAt = (dayOffset: number, time: string): string => vnDateTimeToIso(addDaysToDateKey(FIXED_DAY, dayOffset), time);

export const workflowSeedFingerprint = (): string => {
  const seed = buildWorkflowSeed(fixedAt);
  const notices = buildWorkflowSeedNotifications(fixedAt, (customerId) => WORKFLOW_SEED_CUSTOMER_NAMES[customerId] ?? customerId);
  return sha256Hex(JSON.stringify({ seed, notices, agentCare: SEED_AGENT_CARE }));
};

const getStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** Thay phần mẫu workflow trong `data` bằng bộ mẫu mới; không đụng tới bản ghi không thuộc bộ mẫu. */
export const refreshWorkflowSeed = (data: CrmDataState, now: Date = new Date()): CrmDataState => {
  const todayKey = getVnTodayKey(now);
  const seed = buildWorkflowSeed((dayOffset, time) => vnDateTimeToIso(addDaysToDateKey(todayKey, dayOffset), time));
  const freshNotices = buildSeedNotifications(now).filter((item) => item.id.startsWith(SEED_NOTICE_PREFIX));
  return {
    ...data,
    workflows: [...data.workflows.filter((item) => !SEED_WORKFLOW_ID_SET.has(item.id)), ...seed.workflows],
    workflowVersions: [...data.workflowVersions.filter((item) => !SEED_WORKFLOW_ID_SET.has(item.workflowId)), ...seed.workflowVersions],
    // Tiến độ trên workflow mẫu mang mã nút cũ nên bỏ hẳn; tiến độ của workflow người dùng tải lên giữ nguyên.
    workflowProgress: [...data.workflowProgress.filter((item) => !SEED_WORKFLOW_ID_SET.has(item.workflowId)), ...seed.workflowProgress],
    careLogs: [...data.careLogs.filter((item) => !item.id.startsWith(SEED_CARE_LOG_PREFIX)), ...seed.careLogs],
    notifications: [...data.notifications.filter((item) => !item.id.startsWith(SEED_NOTICE_PREFIX)), ...freshNotices],
    customers: data.customers.map((customer) => (SEED_AGENT_CARE[customer.id] ? { ...customer, agentCare: SEED_AGENT_CARE[customer.id] } : customer)),
  };
};

/** Đã ghi dấu vân tay bộ mẫu hiện tại (gọi sau khi nạp mẫu mới hoàn toàn hoặc sau khi làm mới). */
export const markWorkflowSeedCurrent = (): void => {
  try {
    getStorage()?.setItem(WORKFLOW_SEED_REV_KEY, workflowSeedFingerprint());
  } catch {
    // Không ghi được thì lần sau chỉ làm mới lại, không mất dữ liệu.
  }
};

/** Dữ liệu đã lưu mà dấu vân tay lệch bộ mẫu hiện tại thì làm mới phần mẫu workflow; khớp thì trả nguyên. */
export const syncWorkflowSeed = (data: CrmDataState, now: Date = new Date()): CrmDataState => {
  const storage = getStorage();
  if (!storage) return data;
  let stored: string | null = null;
  try {
    stored = storage.getItem(WORKFLOW_SEED_REV_KEY);
  } catch {
    return data;
  }
  if (stored === workflowSeedFingerprint()) return data;
  const next = refreshWorkflowSeed(data, now);
  markWorkflowSeedCurrent();
  return next;
};
