/**
 * Sinh đồ thị workflow lớn có cấu trúc thật (rẽ nhánh, nghỉ, cuộc gặp, VÒNG quay lại) để thử hiệu năng xếp cây và màn xem trước.
 * Tất định (không dùng ngẫu nhiên) nên kết quả đo lặp lại được. Tôn trọng giới hạn file: tối đa 200 nút, 500 cạnh.
 */
import type { CareWorkflowVersion, NodeKind } from './types';

type Graph = Pick<CareWorkflowVersion, 'startNode' | 'nodes' | 'edges'>;

const KINDS: NodeKind[] = ['TASK', 'CALL', 'DECISION', 'REST', 'TASK', 'CALL', 'MEETING'];

export const generateSampleGraph = (nodeCount: number): Graph => {
  const total = Math.max(4, Math.min(200, Math.floor(nodeCount)));
  const code = (index: number): string => `n${index}`;
  const nodes: Graph['nodes'] = Array.from({ length: total }, (_, index) => {
    const isLast = index === total - 1;
    const kind: NodeKind = index === 0 ? 'TASK' : isLast ? 'GOAL' : index === total - 2 ? 'END' : KINDS[index % KINDS.length];
    return {
      code: code(index),
      title: `Bước ${index + 1}: ${kind === 'CALL' ? 'Gọi khách' : kind === 'REST' ? 'Chờ phản hồi' : kind === 'MEETING' ? 'Gặp trực tiếp' : 'Việc chăm sóc'}`,
      kind,
      stage: `Giai đoạn ${Math.floor(index / 25) + 1}`,
      steps: kind === 'REST' ? [] : [`Thực hiện bước ${index + 1}.`],
      templates: kind === 'CALL' ? [{ code: 'M1', text: 'Em chào [Tên khách], em gọi để trao đổi thêm ạ.', placeholders: ['Tên khách'] }] : [],
      situations: [],
      dayOffset: Math.floor(index / 3),
    };
  });
  const edges: Graph['edges'] = [];
  let order = 0;
  const add = (from: number, to: number, label: string, suffix: string) => {
    if (from === to || to >= total || edges.some((edge) => edge.from === code(from) && edge.to === code(to))) return;
    edges.push({ from: code(from), to: code(to), label, order: order++, condition: { code: `${code(from)}.${suffix}`, text: label } });
  };
  // Các nút cuối (END, GOAL) không có cạnh ra; mọi nút khác đi tiếp, cứ 3 nút có một nhánh nhảy, cứ 7 nút có một vòng quay lại.
  for (let index = 0; index < total - 2; index += 1) {
    add(index, index + 1, 'Đi tiếp', 'tiep');
    if (index % 3 === 1) add(index, index + 3, 'Khách phản hồi nhanh', 'nhanh');
    if (index % 7 === 5 && index > 8) add(index, index - 4, 'Chưa được, làm lại', 'lai');
    if (index % 11 === 4) add(index, total - 2, 'Khách từ chối', 'tuchoi');
  }
  add(total - 3, total - 1, 'Đạt mục tiêu', 'dat');
  return { startNode: code(0), nodes, edges };
};
