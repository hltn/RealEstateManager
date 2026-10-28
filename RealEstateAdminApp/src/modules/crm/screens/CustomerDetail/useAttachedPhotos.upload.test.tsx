import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAttachedPhotos } from './useAttachedPhotos';

// crm-core không có DOM nên `uploadCareLogAttachment` nhận `form: unknown`; web (hook này) PHẢI tự dựng FormData với trường `file`
// (đúng tên trường backend đọc). Test dùng `useCrmApi` giả để bắt đối số thật mà hook truyền đi.
const uploadCareLogAttachment = vi.fn();
vi.mock('@crm/api', async () => {
  const actual = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...actual, useCrmApi: () => ({ uploadCareLogAttachment }) };
});

const makeFile = (name: string, type = 'image/png', size = 4): File => new File([new Uint8Array(size)], name, { type });

beforeEach(() => {
  uploadCareLogAttachment.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:xem-truoc');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => vi.restoreAllMocks());

describe('useAttachedPhotos.addFiles dựng FormData cho crm-core', () => {
  it('mỗi ảnh hợp lệ gọi upload đúng 1 lần với (customerId, FormData có field "file" là chính file đó)', async () => {
    uploadCareLogAttachment.mockResolvedValue({ ok: true, data: { id: 'att-1', status: 'READY' } });
    const { result } = renderHook(() => useAttachedPhotos('cust-1'));
    const file = makeFile('anh.png');

    await act(async () => {
      await result.current.addFiles([file]);
    });

    expect(uploadCareLogAttachment).toHaveBeenCalledTimes(1);
    const [customerId, form] = uploadCareLogAttachment.mock.calls[0];
    expect(customerId).toBe('cust-1');
    expect(form).toBeInstanceOf(FormData);
    const sent = (form as FormData).get('file');
    expect(sent).toBeInstanceOf(File);
    expect((sent as File).name).toBe('anh.png');
    expect((sent as File).type).toBe('image/png');
    expect((sent as File).size).toBe(4);
    expect([...(form as FormData).keys()]).toEqual(['file']);
    expect(result.current.attachmentIds).toEqual(['att-1']);
  });

  it('nhiều ảnh: mỗi ảnh một FormData riêng; file sai định dạng không được gửi', async () => {
    uploadCareLogAttachment.mockResolvedValue({ ok: true, data: { id: 'x', status: 'READY' } });
    const { result } = renderHook(() => useAttachedPhotos('cust-2'));

    await act(async () => {
      await result.current.addFiles([makeFile('a.png'), makeFile('b.gif', 'image/gif'), makeFile('c.png')]);
    });

    const names = uploadCareLogAttachment.mock.calls.map(([, form]) => ((form as FormData).get('file') as File).name);
    expect(names).toEqual(['a.png', 'c.png']);
    expect(uploadCareLogAttachment.mock.calls[0][1]).not.toBe(uploadCareLogAttachment.mock.calls[1][1]);
  });

  it('upload thất bại: ảnh chuyển sang trạng thái error kèm thông báo, không có attachmentId', async () => {
    uploadCareLogAttachment.mockResolvedValue({ ok: false, error: { statusCode: 413, errorCode: 'FILE_TOO_LARGE', message: 'x' } });
    const { result } = renderHook(() => useAttachedPhotos('cust-3'));

    await act(async () => {
      await result.current.addFiles([makeFile('lon.png')]);
    });

    expect(result.current.photos[0].status).toBe('error');
    expect(result.current.attachmentIds).toEqual([]);
  });
});
