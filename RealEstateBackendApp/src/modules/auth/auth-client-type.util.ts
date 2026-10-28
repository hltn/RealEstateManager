import type { FastifyRequest } from 'fastify';

/** Tên header (Node/Fastify luôn hạ chữ thường) phân biệt kênh gọi. */
export const CLIENT_TYPE_HEADER = 'x-client-type';

/** Giá trị duy nhất mở đường "refresh token trong body" (app di động, D6). */
export const MOBILE_CLIENT_TYPE = 'mobile';

/**
 * Request có đến từ app di động không?
 *
 * Chỉ `X-Client-Type: mobile` (không phân biệt hoa/thường, bỏ khoảng trắng đầu/cuối) mới là mobile.
 * Thiếu header, giá trị khác, hoặc header lặp (Node nối thành "mobile, web") đều coi là web
 * => web KHÔNG BAO GIỜ nhận refresh token trong body, vẫn chỉ dùng cookie httpOnly.
 */
export const isMobileClient = (
  req: Pick<FastifyRequest, 'headers'>,
): boolean => {
  const raw = req.headers?.[CLIENT_TYPE_HEADER];
  return (
    typeof raw === 'string' && raw.trim().toLowerCase() === MOBILE_CLIENT_TYPE
  );
};
