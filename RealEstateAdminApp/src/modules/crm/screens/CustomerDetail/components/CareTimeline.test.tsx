import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CareLogView } from '@crm/api';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import { CareTimeline } from './CareTimeline';

const removeSavedCareLogAttachment = vi.fn();

vi.mock('@crm/api', async () => {
  const real = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...real, useCrmApi: () => ({ removeSavedCareLogAttachment }) };
});

/** Nhật ký có `count` ảnh (id att-1..att-N) để thử nhóm "+N" khi vượt 3 thumbnail. */
const withPhotos = (log: CareLogView, count: number): CareLogView => ({
  ...log,
  images: Array.from({ length: count }, (_, index) => ({ src: `https://s3.test/${index + 1}.jpg`, caption: `Ảnh ${index + 1}` })),
  attachmentIds: Array.from({ length: count }, (_, index) => `att-${index + 1}`),
});

const makeLog = (canEdit: boolean): CareLogView => ({
  id: 'l1',
  customerId: 'c1',
  author: { id: 'u1', displayName: 'Hạnh' },
  isPrimaryAuthor: true,
  occurredAt: '2026-10-26T02:00:00.000Z',
  content: 'Đã gọi tư vấn',
  contactChannel: 'CALL',
  contactResult: null,
  nextAction: null,
  source: 'MANUAL',
  workflowRef: null,
  images: [
    { src: 'https://s3.test/a.jpg', caption: 'Ảnh 1' },
    { src: 'https://s3.test/b.jpg', caption: 'Ảnh 2' },
  ],
  attachmentIds: ['att-1', 'att-2'],
  editedAt: null,
  canEdit,
});

const renderTimeline = (careLog: CareLogView, props: Partial<ComponentProps<typeof CareTimeline>> = {}) => {
  const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
  return render(
    <MemoryRouter>
      <CrmProvider store={store}>
        <CareTimeline careLogs={[careLog]} customerId="c1" {...props} />
      </CrmProvider>
    </MemoryRouter>,
  );
};

describe('CareTimeline (PT-028): nút "Ghi chú" ở đầu thẻ, cùng hàng tiêu đề', () => {
  it('có onAddNote: nút "Ghi chú" nằm TRONG hàng tiêu đề "Nhật ký chăm sóc" (cùng khối với số mục), bấm gọi onAddNote', () => {
    const onAddNote = vi.fn();
    renderTimeline(makeLog(false), { onAddNote });
    const card = screen.getByRole('region', { name: 'Nhật ký chăm sóc' });
    const heading = within(card).getByRole('heading', { level: 3, name: 'Nhật ký chăm sóc' });
    // Hàng tiêu đề = khối cha chung của tiêu đề và nút (không phải khối riêng phía trên thẻ).
    const headerRow = heading.closest('div.flex.justify-between') as HTMLElement;
    const button = within(headerRow).getByRole('button', { name: 'Ghi chú' });
    expect(within(headerRow).getByText('1 mục')).toBeInTheDocument();
    fireEvent.click(button);
    expect(onAddNote).toHaveBeenCalledTimes(1);
  });

  it('hàng tiêu đề cho phép khối "số mục + nút Ghi chú" xuống dòng (không bẻ tiêu đề thành nhiều dòng ở cột hẹp), số mục không bị ngắt (F-2)', () => {
    renderTimeline(makeLog(false), { onAddNote: vi.fn() });
    const card = screen.getByRole('region', { name: 'Nhật ký chăm sóc' });
    const heading = within(card).getByRole('heading', { level: 3, name: 'Nhật ký chăm sóc' });
    expect(heading.closest('div.flex.justify-between')).toHaveClass('flex-wrap');
    expect(within(card).getByText('1 mục')).toHaveClass('whitespace-nowrap');
  });

  it('không có onAddNote (mobile dùng thanh đáy): không có nút "Ghi chú" trong thẻ', () => {
    renderTimeline(makeLog(false));
    expect(screen.queryByRole('button', { name: 'Ghi chú' })).toBeNull();
    expect(screen.getByText('1 mục')).toBeInTheDocument();
  });

  it('danh sách trần (isFramed = false) không có đầu thẻ nên không có nút "Ghi chú" dù truyền onAddNote', () => {
    renderTimeline(makeLog(false), { isFramed: false, onAddNote: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Ghi chú' })).toBeNull();
  });
});

describe('CareTimeline: gỡ ảnh khỏi nhật ký đã lưu', () => {
  beforeEach(() => removeSavedCareLogAttachment.mockReset());

  it('chỉ hiện nút gỡ khi người xem còn quyền sửa nhật ký (canEdit)', () => {
    const { unmount } = renderTimeline(makeLog(false));
    expect(screen.queryAllByTestId('care-log-photo-remove')).toHaveLength(0);
    unmount();

    renderTimeline(makeLog(true));
    expect(screen.getAllByTestId('care-log-photo-remove')).toHaveLength(2);
  });

  it('xác nhận mới gọi API, đúng id ảnh được chọn (không nhầm ảnh khác); "Giữ ảnh" thì không gọi', async () => {
    removeSavedCareLogAttachment.mockResolvedValue({ ok: true, data: undefined });
    renderTimeline(makeLog(true));

    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh 2 khỏi nhật ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Giữ ảnh' }));
    expect(removeSavedCareLogAttachment).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh 2 khỏi nhật ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gỡ ảnh' }));
    await waitFor(() => expect(removeSavedCareLogAttachment).toHaveBeenCalledTimes(1));
    expect(removeSavedCareLogAttachment).toHaveBeenCalledWith('c1', 'att-2');
  });

  it('nhật ký > 3 ảnh: "+N" mở rộng để gỡ được cả ảnh trong nhóm ẩn (đúng id), "Thu gọn" ẩn lại', async () => {
    removeSavedCareLogAttachment.mockResolvedValue({ ok: true, data: undefined });
    renderTimeline(withPhotos(makeLog(true), 5));
    expect(screen.getAllByTestId('care-log-photo-remove')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Hiện thêm 2 ảnh' }));
    expect(screen.getAllByTestId('care-log-photo')).toHaveLength(5);
    expect(screen.getAllByTestId('care-log-photo-remove')).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh 5 khỏi nhật ký' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gỡ ảnh' }));
    await waitFor(() => expect(removeSavedCareLogAttachment).toHaveBeenCalledWith('c1', 'att-5'));

    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn' }));
    expect(screen.getAllByTestId('care-log-photo')).toHaveLength(3);
  });

  it('người chỉ xem (không canEdit): "+N" vẫn là lối mở lightbox, không mở rộng, không có nút gỡ', () => {
    renderTimeline(withPhotos(makeLog(false), 5));
    expect(screen.getByRole('button', { name: 'Xem tất cả 5 ảnh' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hiện thêm/ })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('care-log-photo')).toHaveLength(3);
    expect(screen.queryAllByTestId('care-log-photo-remove')).toHaveLength(0);
  });
});

describe('CareTimeline: nút Sửa nhật ký (PT-022) theo canEdit do BE trả, không kiểm 24 giờ ở FE', () => {
  const renderWithEdit = (careLog: CareLogView, onEdit?: (log: CareLogView) => void) => {
    const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
    return render(
      <MemoryRouter>
        <CrmProvider store={store}>
          <CareTimeline careLogs={[careLog]} customerId="c1" onEdit={onEdit} />
        </CrmProvider>
      </MemoryRouter>,
    );
  };

  it('canEdit = true: hiện nút Sửa, bấm gọi onEdit với đúng nhật ký (kể cả nhật ký rất cũ, FE không có giới hạn giờ)', () => {
    const onEdit = vi.fn();
    const oldLog: CareLogView = { ...makeLog(true), occurredAt: '2025-01-01T02:00:00.000Z' };
    renderWithEdit(oldLog, onEdit);
    fireEvent.click(screen.getByRole('button', { name: /^Sửa nhật ký/ }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(oldLog);
  });

  it('canEdit = false: KHÔNG có nút Sửa (dù nhật ký vừa tạo)', () => {
    renderWithEdit({ ...makeLog(false), occurredAt: new Date().toISOString() }, vi.fn());
    expect(screen.queryByRole('button', { name: /^Sửa nhật ký/ })).toBeNull();
  });

  it('không truyền onEdit (nơi chỉ xem): ẩn nút Sửa dù canEdit = true', () => {
    renderWithEdit(makeLog(true));
    expect(screen.queryByRole('button', { name: /^Sửa nhật ký/ })).toBeNull();
  });

  it('nhật ký đã sửa có chữ "(đã sửa)"; chưa sửa thì không', () => {
    const { unmount } = renderWithEdit({ ...makeLog(true), editedAt: '2026-10-27T02:00:00.000Z' });
    expect(screen.getByText('(đã sửa)')).toBeInTheDocument();
    unmount();
    renderWithEdit(makeLog(true));
    expect(screen.queryByText('(đã sửa)')).toBeNull();
  });
});
