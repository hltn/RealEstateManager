/** Lỗi do backend trả về (BusinessException/HttpException), giữ nguyên mã và thông điệp gốc để chuyển cho AI. */
export class BackendError extends Error {
  constructor(
    readonly statusCode: number,
    readonly errorCode: string | undefined,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}

/** Lỗi do chính MCP sinh ra (thiếu scope, không với tới backend...). Mã có tiền tố MCP_ để không lẫn với ErrorCode của backend. */
export class McpToolError extends Error {
  constructor(
    readonly errorCode:
      | 'MCP_SCOPE_DENIED'
      | 'MCP_BACKEND_UNREACHABLE'
      | 'MCP_RESPONSE_INVALID'
      | 'MCP_INPUT_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'McpToolError';
  }
}
