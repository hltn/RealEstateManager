import type { CareLog } from '@crm/types/crm';

/**
 * Nhật ký `AGENT_NOTICE` là dòng vết do agent ghi khi đi qua một nút workflow, KHÔNG phải lần liên hệ khách.
 * Mọi phép tính dựa trên "lần chăm sóc gần nhất" (lastCareLogAt, ngày chưa chăm, nhắc khách lâu chưa chăm, thống kê số nhật ký)
 * phải loại chúng ra; nếu không, agent ghi vết mỗi ngày sẽ khiến khách không bao giờ bị coi là "lâu chưa chăm".
 */
export const isAgentNotice = (log: Pick<CareLog, 'source'>): boolean => log.source === 'AGENT_NOTICE';

/** Nhật ký tính là một lần chăm sóc của người (mọi nguồn trừ `AGENT_NOTICE`). */
export const isContactLog = (log: Pick<CareLog, 'source'>): boolean => !isAgentNotice(log);
