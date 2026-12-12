import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

export interface RequestContext {
  requestId: string;
  /** IP kết nối trực tiếp và User-Agent (đã cắt ngắn) — chỉ để ghi audit, không dùng để ra quyết định. */
  ip?: string;
  userAgent?: string;
  /**
   * Chỉ có khi request mang JWT đổi từ token AI: `JwtAuthGuard` gán sau khi xác thực để `CrmAuditLogService` ghi
   * "AI nào làm" mà không phải truyền qua từng service. Chỉ để audit, không dùng để ra quyết định.
   */
  agentCredentialId?: string;
  agentCredentialName?: string;
}

/**
 * Singleton ALS instance — dùng chung giữa middleware và service.
 * Export trực tiếp để middleware có thể dùng mà không cần DI (tránh circular dependency).
 */
export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

@Injectable()
export class RequestContextService {
  /**
   * Lấy Request ID từ AsyncLocalStorage context của request đang chạy.
   * Trả về 'unknown' nếu được gọi ngoài ngữ cảnh HTTP request (ví dụ: cron job, script).
   */
  getRequestId(): string {
    return requestContextStorage.getStore()?.requestId ?? 'unknown';
  }
}
