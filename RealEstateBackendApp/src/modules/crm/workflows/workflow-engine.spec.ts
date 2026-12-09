import {
  applyStep,
  findNode,
  isTerminalNode,
  nextNodes,
  outgoingEdges,
  progressPercent,
  reachableFromStart,
  visitCounts,
  visitedNodeSet,
} from './workflow-engine';
import {
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from './workflow.constants';
import type {
  VisitedEntry,
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
} from './workflow.types';

const node = (
  code: string,
  kind: WorkflowNode['kind'] = 'TASK',
): WorkflowNode => ({
  code,
  title: code,
  kind,
  steps: [],
  templates: [],
  situations: [],
});
const edge = (
  from: string,
  to: string,
  order = 0,
  conditionCode?: string,
): WorkflowEdge => ({
  from,
  to,
  label: `${from}->${to}`,
  order,
  ...(conditionCode
    ? { condition: { code: conditionCode, text: conditionCode } }
    : {}),
});
const at = new Date('2026-12-01T01:00:00.000Z');
const visit = (nodeCode: string): VisitedEntry => ({
  nodeCode,
  at,
  kind: WorkflowVisitedKind.REMINDER,
  delivery: WorkflowVisitedDelivery.NOTIFIED,
  text: '',
});
const input = {
  kind: WorkflowVisitedKind.REMINDER,
  delivery: WorkflowVisitedDelivery.NONE,
  text: '',
};

/** a -> b -> c(END); b -> a là chu trình "chưa nghe máy thì gọi lại"; d không ai trỏ tới. */
const graph: WorkflowGraph = {
  startNode: 'a',
  nodes: [
    node('a', 'CALL'),
    node('b', 'DECISION'),
    node('c', 'END'),
    node('d'),
  ],
  edges: [
    edge('a', 'b'),
    edge('b', 'c', 2, 'dong-y'),
    edge('b', 'a', 1, 'chua-nghe'),
    edge('d', 'a'),
  ],
};

describe('workflow-engine', () => {
  describe('đồ thị tuyến tính', () => {
    const linear: WorkflowGraph = {
      startNode: 'a',
      nodes: [node('a'), node('b'), node('c', 'GOAL')],
      edges: [edge('a', 'b'), edge('b', 'c')],
    };

    it('đi từng bước tới nút đích, tiến độ tăng đều và đạt 100 ở GOAL', () => {
      let state = { currentNode: 'a', visited: [visit('a')] };
      expect(progressPercent(linear, state)).toBe(33);
      const step1 = applyStep(linear, state, { ...input, toNode: 'b' }, at);
      expect(step1.ok).toBe(true);
      if (!step1.ok) return;
      state = step1.progress;
      expect(progressPercent(linear, state)).toBe(67);
      const step2 = applyStep(linear, state, { ...input, toNode: 'c' }, at);
      expect(step2.ok && step2.progress.currentNode).toBe('c');
      if (step2.ok) expect(progressPercent(linear, step2.progress)).toBe(100);
    });

    it('không đi tắt qua nút khác', () => {
      expect(
        applyStep(
          linear,
          { currentNode: 'a', visited: [] },
          { ...input, toNode: 'c' },
          at,
        ),
      ).toEqual({ ok: false, reason: 'EDGE_NOT_FOUND' });
    });
  });

  describe('đồ thị rẽ nhánh và nhập lại', () => {
    const diamond: WorkflowGraph = {
      startNode: 'a',
      nodes: [node('a', 'DECISION'), node('b'), node('c'), node('d', 'END')],
      edges: [
        edge('a', 'b', 0, 'a#co'),
        edge('a', 'c', 1, 'a#khong'),
        edge('b', 'd'),
        edge('c', 'd'),
      ],
    };

    it('nextNodes từ nút rẽ nhánh trả đủ hai nhánh theo thứ tự order', () => {
      const options = nextNodes(diamond, {
        currentNode: 'a',
      });
      expect(options.map((o) => o.node.code)).toEqual(['b', 'c']);
      expect(options.map((o) => o.edge.condition?.code)).toEqual([
        'a#co',
        'a#khong',
      ]);
    });

    it('hai nhánh nhập lại một nút: đi nhánh nào cũng tới d', () => {
      [
        ['b', 'a#co'],
        ['c', 'a#khong'],
      ].forEach(([branch, code]) => {
        const first = applyStep(
          diamond,
          { currentNode: 'a', visited: [visit('a')] },
          { ...input, toNode: branch, conditionCode: code },
          at,
        );
        expect(first.ok).toBe(true);
        if (!first.ok) return;
        const second = applyStep(
          diamond,
          first.progress,
          { ...input, toNode: 'd' },
          at,
        );
        expect(second.ok && second.progress.currentNode).toBe('d');
      });
    });

    it('conditionCode của nhánh này không dùng được cho nhánh kia', () => {
      expect(
        applyStep(
          diamond,
          { currentNode: 'a', visited: [] },
          { ...input, toNode: 'b', conditionCode: 'a#khong' },
          at,
        ),
      ).toEqual({ ok: false, reason: 'EDGE_NOT_FOUND' });
    });
  });

  describe('nút kết thúc', () => {
    it('END và GOAL là nút kết thúc, các loại khác thì không', () => {
      expect(isTerminalNode(node('x', 'END'))).toBe(true);
      expect(isTerminalNode(node('x', 'GOAL'))).toBe(true);
      expect(isTerminalNode(node('x', 'MEETING'))).toBe(false);
      expect(isTerminalNode(undefined)).toBe(false);
    });

    it('nút END không có cạnh ra nên nextNodes rỗng', () => {
      expect(nextNodes(graph, { currentNode: 'c' })).toEqual([]);
    });

    it('findNode trả undefined cho mã không có', () => {
      expect(findNode(graph, 'zzz')).toBeUndefined();
      expect(findNode(graph, 'b')?.kind).toBe('DECISION');
    });
  });

  describe('chu trình và dữ liệu lạ', () => {
    it('outgoingEdges sắp theo order rồi theo thứ tự khai báo', () => {
      expect(outgoingEdges(graph, 'b').map((item) => item.to)).toEqual([
        'a',
        'c',
      ]);
      const ties: WorkflowGraph = {
        startNode: 'a',
        nodes: [node('a'), node('x'), node('y')],
        edges: [edge('a', 'y'), edge('a', 'x')],
      };
      expect(outgoingEdges(ties, 'a').map((item) => item.to)).toEqual([
        'y',
        'x',
      ]);
    });

    it('nextNodes cho cạnh quay lại (chu trình), bỏ cạnh tới nút không tồn tại, rỗng khi chưa có tiến độ', () => {
      expect(
        nextNodes(graph, { currentNode: 'b' }).map(
          (option) => option.node.code,
        ),
      ).toEqual(['a', 'c']);
      const broken = { ...graph, edges: [...graph.edges, edge('c', 'ghost')] };
      expect(nextNodes(broken, { currentNode: 'c' })).toEqual([]);
      expect(nextNodes(graph, null)).toEqual([]);
    });

    it('visited gồm cả nút hiện tại, không đếm trùng khi lặp vòng; visitCounts đếm số lần', () => {
      const progress = {
        currentNode: 'a',
        visited: [visit('a'), visit('b'), visit('a')],
      };
      expect(visitedNodeSet(progress)).toEqual(new Set(['a', 'b']));
      expect(visitCounts(progress).get('a')).toBe(2);
    });

    it('reachableFromStart dừng được trên đồ thị có vòng và loại nút mồ côi', () => {
      expect(reachableFromStart(graph)).toEqual(new Set(['a', 'b', 'c']));
    });

    it('chịu được vòng tự trỏ và hai nút trỏ nhau', () => {
      const loop: WorkflowGraph = {
        startNode: 'x',
        nodes: [node('x'), node('y')],
        edges: [edge('x', 'x'), edge('x', 'y'), edge('y', 'x')],
      };
      expect(reachableFromStart(loop)).toEqual(new Set(['x', 'y']));
      expect(
        progressPercent(loop, {
          currentNode: 'x',
          visited: [visit('x'), visit('x')],
        }),
      ).toBe(50);
    });

    it('startNode không có trong đồ thị thì không với tới nút nào', () => {
      expect(reachableFromStart({ ...graph, startNode: 'khong-co' }).size).toBe(
        0,
      );
    });
  });

  describe('progressPercent', () => {
    it('đếm nút khác nhau chia nút với tới được, không giảm khi quay vòng, tới END là 100', () => {
      expect(progressPercent(graph, null)).toBe(0);
      expect(
        progressPercent(graph, { currentNode: 'a', visited: [visit('a')] }),
      ).toBe(33);
      expect(
        progressPercent(graph, {
          currentNode: 'b',
          visited: [visit('a'), visit('b')],
        }),
      ).toBe(67);
      expect(
        progressPercent(graph, {
          currentNode: 'a',
          visited: [visit('a'), visit('b'), visit('a')],
        }),
      ).toBe(67);
      expect(
        progressPercent(graph, { currentNode: 'c', visited: [visit('a')] }),
      ).toBe(100);
    });
  });

  describe('applyStep', () => {
    it('đi theo cạnh hợp lệ, ghi conditionCode và thông tin truy vết, cho phép quay lại nút cũ, không sửa đầu vào', () => {
      const base = { currentNode: 'b', visited: [visit('a'), visit('b')] };
      const back = applyStep(
        graph,
        base,
        {
          ...input,
          toNode: 'a',
          conditionCode: 'chua-nghe',
          text: 'gọi lại',
          careLogId: 'log1',
          byCredentialId: 'cred1',
          tokenName: 'Claude của Lan',
        },
        at,
      );
      expect(back.ok).toBe(true);
      if (!back.ok) return;
      expect(back.progress.currentNode).toBe('a');
      expect(back.progress.visited).toHaveLength(3);
      expect(back.progress.visited[2]).toMatchObject({
        conditionCode: 'chua-nghe',
        careLogId: 'log1',
        byCredentialId: 'cred1',
        tokenName: 'Claude của Lan',
        at,
      });
      expect(base.visited).toHaveLength(2);
      expect(base.currentNode).toBe('b');
    });

    it('không có conditionCode thì lấy mã của cạnh đã đi', () => {
      const result = applyStep(
        graph,
        { currentNode: 'b', visited: [] },
        { ...input, toNode: 'c' },
        at,
      );
      expect(result.ok && result.progress.visited[0].conditionCode).toBe(
        'dong-y',
      );
    });

    it('từ chối cạnh không xuất phát từ nút hiện tại, sai điều kiện hoặc nút không tồn tại', () => {
      const base = { currentNode: 'a', visited: [visit('a')] };
      expect(applyStep(graph, base, { ...input, toNode: 'c' }, at)).toEqual({
        ok: false,
        reason: 'EDGE_NOT_FOUND',
      });
      expect(
        applyStep(
          graph,
          { currentNode: 'b', visited: [] },
          { ...input, toNode: 'c', conditionCode: 'sai-ma' },
          at,
        ),
      ).toEqual({ ok: false, reason: 'EDGE_NOT_FOUND' });
      expect(applyStep(graph, base, { ...input, toNode: 'zzz' }, at)).toEqual({
        ok: false,
        reason: 'NODE_NOT_FOUND',
      });
    });
  });
});
