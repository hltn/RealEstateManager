import { AxiosError, type AxiosInstance, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configureCrmCore } from '../../config';
import { CrmApiException } from './crmErrors';
import { createHttpCrmApi } from '../httpCrmApi';
import { postCareLogAttachment } from './careApi';

// Tải ảnh đính kèm: crm-core không biết `File`/`FormData` (không DOM) nên chỉ chuyển nguyên `form` do nền tảng dựng.
// Test khóa đúng 3 điều: URL (có mã hóa id), body là CHÍNH đối tượng form (không bị thay/bọc), `signal` đi kèm.

const post = vi.fn();

beforeEach(() => {
  post.mockReset();
  configureCrmCore({ httpClient: { request: vi.fn(), post } as unknown as AxiosInstance, useAuthUser: () => null });
});

const failure = (status: number, data: unknown): AxiosError => {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  return new AxiosError('x', 'ERR_BAD_REQUEST', config, {}, { status, data, statusText: '', headers: {}, config } as AxiosResponse);
};

describe('postCareLogAttachment', () => {
  it('gửi POST tới care-log-attachments của đúng khách, đúng form (cùng tham chiếu) và đúng signal; trả `data.data`', async () => {
    post.mockResolvedValue({ data: { data: { id: 'att1', status: 'READY' } } });
    const form = { marker: 'form-do-nen-tang-dung' };
    const controller = { aborted: false } as AbortSignal;

    const result = await postCareLogAttachment('c1', form, controller);

    expect(result).toEqual({ id: 'att1', status: 'READY' });
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body, options] = post.mock.calls[0];
    expect(url).toBe('/crm/customers/c1/care-log-attachments');
    expect(body).toBe(form);
    expect(options).toEqual({ signal: controller });
    expect(options.signal).toBe(controller);
  });

  it('mã hóa id khách trong URL (chặn chèn đường dẫn)', async () => {
    post.mockResolvedValue({ data: { data: { id: 'a', status: 'READY' } } });
    await postCareLogAttachment('a/b?x=1', {});
    expect(post.mock.calls[0][0]).toBe('/crm/customers/a%2Fb%3Fx%3D1/care-log-attachments');
  });

  it('không truyền signal thì options.signal là undefined (không bịa signal)', async () => {
    post.mockResolvedValue({ data: { data: { id: 'a', status: 'READY' } } });
    await postCareLogAttachment('c1', {});
    expect(post.mock.calls[0][2]).toEqual({ signal: undefined });
  });

  it('lỗi HTTP (413) được chuẩn hóa thành CrmApiException mang statusCode', async () => {
    post.mockRejectedValue(failure(413, { statusCode: 413, message: 'Too large' }));
    const error = await postCareLogAttachment('c1', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CrmApiException);
    expect((error as CrmApiException).apiError.statusCode).toBe(413);
  });

  it('chưa cấu hình crm-core: lỗi cấu hình nổi lên nguyên văn (không gói thành lỗi mạng)', async () => {
    const { resetCrmCoreConfig } = await import('../../config');
    resetCrmCoreConfig();
    await expect(postCareLogAttachment('c1', {})).rejects.toThrow(/configureCrmCore/);
  });
});

describe('CrmApi.uploadCareLogAttachment (httpCrmApi)', () => {
  it('chuyển nguyên form + signal xuống postCareLogAttachment và bọc kết quả thành ApiResult', async () => {
    post.mockResolvedValue({ data: { data: { id: 'att2', status: 'READY' } } });
    const api = createHttpCrmApi({ invalidate: () => undefined, getContext: () => ({}) as never, getPersonaFields: () => new Map() } as never);
    const form = { marker: 'form' };
    const signal = { aborted: false } as AbortSignal;

    const ok = await api.uploadCareLogAttachment('c9', form, signal);

    expect(ok).toEqual({ ok: true, data: { id: 'att2', status: 'READY' } });
    expect(post.mock.calls[0][1]).toBe(form);
    expect(post.mock.calls[0][2].signal).toBe(signal);

    post.mockRejectedValue(failure(404, { statusCode: 404, message: 'Not found' }));
    const failed = await api.uploadCareLogAttachment('c9', form);
    expect(failed.ok).toBe(false);
  });
});
