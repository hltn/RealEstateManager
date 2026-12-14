/** WorkflowTree / WorkflowTextList / WorkflowNodeDetail: dựng được với Simona, chọn nút bằng bàn phím, chuyển chế độ danh sách, panel chi tiết. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import simonaRaw from './__fixtures__/care-workflow-simona.json?raw';
import type { TreeGraph, TreeProgress } from './treeState';
import { WorkflowNodeDetail } from './WorkflowNodeDetail';
import { WorkflowTree } from './WorkflowTree';

// jsdom không có ResizeObserver / DOMMatrix mà React Flow cần để đo khung.
beforeAll(() => {
  class ResizeObserverStub {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    },
  );
});

// File mẫu của backend đã ở dạng chuẩn (mã nút, cạnh có thứ tự) nên dùng thẳng làm đồ thị.
const graph = JSON.parse(simonaRaw) as TreeGraph;
// Khách đang ở N03 sau khi qua N02: N04/N05 là bước kế; N01 (nút bắt đầu) không có trong visited nhưng vẫn "đã qua".
const progress: TreeProgress = {
  currentNode: 'N03',
  visited: [
    { nodeCode: 'N02', at: '2026-12-01T01:00:00.000Z', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'Kết bạn Zalo và gọi lần 1' },
    { nodeCode: 'N03', at: '2026-12-01T02:00:00.000Z', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'Khách chưa nghe máy' },
  ],
};

const Harness = ({ withProgress = true, defaultView }: { withProgress?: boolean; defaultView?: 'GRAPH' | 'LIST' }) => {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div>
      <WorkflowTree version={graph} progress={withProgress ? progress : null} selectedNode={selected} onSelectNode={setSelected} defaultView={defaultView} readOnly />
      <WorkflowNodeDetail version={graph} nodeCode={selected} progress={withProgress ? progress : null} onSelectNode={setSelected} />
    </div>
  );
};

describe('WorkflowTree', () => {
  it('dựng đủ nút Simona, đánh dấu nút đang ở / bước kế / đã qua và nút cuộc gặp', () => {
    render(<Harness />);
    expect(screen.getByTestId('wf-node-N01')).toBeInTheDocument();
    expect(screen.getByTestId(`wf-node-${progress.currentNode}`)).toHaveAttribute('data-status', 'CURRENT');
    expect(screen.getByTestId('wf-node-N01')).toHaveAttribute('data-status', 'VISITED');
    expect(document.querySelectorAll('[data-status="NEXT"]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('wf-node-N51')).toHaveTextContent('Cuộc gặp');
    expect(screen.getByText('Chỉ xem')).toBeInTheDocument();
  });

  it('thẻ nút là nút bấm focus được: Enter và Space chọn nút, panel chi tiết hiện đúng nút', () => {
    render(<Harness />);
    expect(screen.getByTestId('wf-node-detail-empty')).toBeInTheDocument();
    const target = screen.getByTestId('wf-node-N01');
    expect(target).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(target, { key: 'Enter' });
    expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByTestId('wf-node-detail')).getByRole('heading', { level: 3 })).toHaveTextContent('Có số điện thoại khách');
    fireEvent.keyDown(screen.getByTestId('wf-node-N51'), { key: ' ' });
    expect(within(screen.getByTestId('wf-node-detail')).getByRole('heading', { level: 3 })).toHaveTextContent('Gọi mời xem dự án');
  });

  it('tìm nút theo mã (N03): Enter chọn kết quả đầu', () => {
    render(<Harness />);
    const search = screen.getByRole('searchbox', { name: /Tìm nút/ });
    fireEvent.change(search, { target: { value: 'N03' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(screen.getByTestId('wf-node-detail')).getByRole('heading', { level: 3 })).toHaveTextContent('Khách nghe máy hoặc trả lời?');
  });

  it('nút chuyển sang danh sách chữ rồi quay lại sơ đồ, vẫn chọn được nút', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem dạng danh sách' }));
    expect(screen.getByTestId('wf-text-list')).toBeInTheDocument();
    expect(screen.queryByTestId('wf-graph')).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: /Giai đoạn 1/ });
    fireEvent.click(within(section).getAllByRole('button', { pressed: false })[0]);
    expect(screen.getByTestId('wf-node-detail')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem dạng sơ đồ' }));
    expect(screen.getByTestId('wf-graph')).toBeInTheDocument();
  });

  it('mở thẳng ở dạng danh sách khi defaultView=LIST, không tiến độ thì không có nhãn trạng thái', () => {
    render(<Harness withProgress={false} defaultView="LIST" />);
    expect(screen.getByTestId('wf-text-list')).toBeInTheDocument();
    expect(screen.queryByText('Đang ở đây')).not.toBeInTheDocument();
  });
});

describe('WorkflowNodeDetail', () => {
  it('nút có mẫu tin: hiện mã, chỗ trống dạng {tên}, điều kiện đi tiếp và nội dung đã gửi tại nút khi có tiến độ', () => {
    const withTemplate = graph.nodes.find((item) => item.templates.some((template) => template.placeholders.length > 0));
    expect(withTemplate).toBeDefined();
    render(<WorkflowNodeDetail version={graph} nodeCode={withTemplate?.code ?? null} progress={progress} />);
    const detail = screen.getByTestId('wf-node-detail');
    const template = withTemplate?.templates.find((item) => item.placeholders.length > 0);
    expect(within(detail).getAllByText(`{${template?.placeholders[0]}}`).length).toBeGreaterThan(0);
    expect(within(detail).getByText('Đi tiếp khi')).toBeInTheDocument();
    expect(within(detail).getByText('Đã gửi / đã nhắc tại nút này')).toBeInTheDocument();
  });

  it('nội dung có thẻ HTML được hiển thị như chữ, không chạy', () => {
    const hostile = { ...graph, nodes: graph.nodes.map((item, index) => (index === 0 ? { ...item, title: '<img src=x onerror=alert(1)>', steps: ['<b>đậm</b>'] } : item)) };
    render(<WorkflowNodeDetail version={hostile} nodeCode={hostile.nodes[0].code} />);
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(screen.getByText('<b>đậm</b>')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });

  it('không chọn nút: hiện lời nhắc chọn', () => {
    render(<WorkflowNodeDetail version={graph} nodeCode={null} />);
    expect(screen.getByTestId('wf-node-detail-empty')).toBeInTheDocument();
  });
});
