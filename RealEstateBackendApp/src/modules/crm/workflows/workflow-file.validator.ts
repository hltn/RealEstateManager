/**
 * Kiểm file JSON workflow tải lên (tài liệu 03, mục 3.2). Hàm thuần, không đụng DB.
 *
 * Hai tầng:
 *   1. Cấu trúc: đọc từ JSON Schema (`care-workflow.schema.json`), nguồn duy nhất, qua bộ kiểm tối giản.
 *   2. Luật nghiệp vụ mà schema không diễn tả được: khóa nguy hiểm, mã nút và mã điều kiện duy nhất,
 *      `startNode` và `from`/`to` trỏ tới nút có thật, mã mẫu tin duy nhất trong nút.
 *
 * Kết quả: `ok:true` kèm file và cảnh báo (không chặn), hoặc `ok:false` với
 *   - 415 `WORKFLOW_FORMAT_UNSUPPORTED`: không phải JSON (HTML, Word, JSON hỏng), kèm gợi ý.
 *   - 422 `WORKFLOW_VALIDATION_FAILED`: là JSON nhưng sai luật, danh sách lỗi theo JSON pointer.
 * Thông điệp và đường dẫn giống prototype `stnd-crm-unified` để màn báo lỗi hai bên hiển thị y hệt.
 */
import {
  isRecord,
  pointerSegment,
  validateAgainstSchema,
} from './json-schema-subset.validator';
import { getWorkflowSchema } from './workflow-assets';
import { reachableFromStart } from './workflow-engine';
import {
  FORBIDDEN_JSON_KEYS,
  MAX_VALIDATION_ERRORS,
  NODE_KINDS,
  WORKFLOW_LIMITS,
  WorkflowWarningCode,
} from './workflow.constants';
import type {
  CareWorkflowFile,
  ValidationError,
  ValidationResult,
  WorkflowEdge,
  WorkflowEdgeInput,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeInput,
  WorkflowWarning,
} from './workflow.types';

/** Gợi ý đi kèm lỗi 415. */
export const FORMAT_UNSUPPORTED_HINT =
  'Hệ thống chỉ nhận file JSON theo hướng dẫn. Hãy chuyển tài liệu sang JSON (dùng prompt mẫu để nhờ AI chuyển) rồi tải lên lại.';

/** Đuôi file rõ ràng không phải JSON: từ chối sớm với 415 thay vì cố đọc. */
const NON_JSON_EXTENSION = /\.(html?|docx?|pdf|txt|md|xlsx?)$/i;

/** Gom lỗi, chặn ở MAX_VALIDATION_ERRORS và có thể hỏi "đường dẫn này đã có lỗi chưa". */
class ErrorCollector {
  readonly list: ValidationError[] = [];
  private readonly paths = new Set<string>();

  add(path: string, message: string): void {
    this.paths.add(path);
    if (this.list.length < MAX_VALIDATION_ERRORS) {
      this.list.push({ path, message });
    } else if (this.list.length === MAX_VALIDATION_ERRORS) {
      this.list.push({
        path: '',
        message: `Còn nhiều lỗi khác. Sửa các lỗi trên rồi tải lại để xem tiếp (chỉ hiện ${MAX_VALIDATION_ERRORS} lỗi đầu).`,
      });
    }
  }

  has(path: string): boolean {
    return this.paths.has(path);
  }
}

/**
 * Duyệt toàn bộ cây JSON tìm khóa nguy hiểm. Dùng vòng lặp với ngăn xếp (không đệ quy) vì file có thể
 * lồng sâu bất thường. `JSON.parse` tạo `__proto__` thành khóa sở hữu bình thường nên `Object.keys` thấy được.
 */
const findForbiddenKeys = (root: unknown, errors: ErrorCollector): void => {
  const stack: { value: unknown; path: string }[] = [{ value: root, path: '' }];
  while (stack.length > 0) {
    const { value, path } = stack.pop() as { value: unknown; path: string };
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        stack.push({ value: item, path: `${path}/${index}` }),
      );
    } else if (isRecord(value)) {
      Object.keys(value).forEach((key) => {
        const childPath = `${path}/${pointerSegment(key)}`;
        if (FORBIDDEN_JSON_KEYS.includes(key)) {
          errors.add(childPath, `Khóa "${key}" không được phép.`);
        }
        stack.push({ value: value[key], path: childPath });
      });
    }
  }
};

/** Ký tự điều khiển (trừ xuống dòng, tab) vô nghĩa trong nội dung chăm sóc và làm hỏng hiển thị. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Bỏ ký tự điều khiển khỏi mọi chuỗi trong cây JSON, sửa tại chỗ. Chạy trước khi kiểm để
 * chuỗi chỉ gồm ký tự điều khiển bị coi là rỗng. Dùng ngăn xếp thay vì đệ quy vì file có thể lồng sâu.
 */
const stripControlChars = (root: unknown): void => {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'string')
          value[index] = item.replace(CONTROL_CHARS, '');
        else stack.push(item);
      });
    } else if (isRecord(value)) {
      Object.keys(value).forEach((key) => {
        const child = value[key];
        if (typeof child === 'string')
          value[key] = child.replace(CONTROL_CHARS, '');
        else stack.push(child);
      });
    }
  }
};

/** Luật nghiệp vụ tầng 2. Chỉ chạy trên phần đọc được, bỏ qua chỗ schema đã báo lỗi để không báo trùng. */
const checkGraphRules = (
  parsed: Record<string, unknown>,
  errors: ErrorCollector,
): void => {
  const nodeCodes = new Map<string, number>();
  const nodes = Array.isArray(parsed.nodes)
    ? (parsed.nodes as unknown[])
    : null;

  nodes?.slice(0, WORKFLOW_LIMITS.maxNodes + 1).forEach((node, index) => {
    if (!isRecord(node)) return;
    const path = `/nodes/${index}`;
    const code = node.code;
    if (typeof code === 'string' && !errors.has(`${path}/code`)) {
      const first = nodeCodes.get(code);
      if (first !== undefined) {
        errors.add(
          `${path}/code`,
          `Mã "${code}" trùng với nút /nodes/${first}.`,
        );
      } else {
        nodeCodes.set(code, index);
      }
    }
    if (Array.isArray(node.templates)) {
      const seen = new Map<string, number>();
      node.templates.forEach((template, templateIndex) => {
        if (!isRecord(template) || typeof template.code !== 'string') return;
        const codePath = `${path}/templates/${templateIndex}/code`;
        if (errors.has(codePath)) return;
        const first = seen.get(template.code);
        if (first !== undefined) {
          errors.add(
            codePath,
            `Mã mẫu tin trùng với /templates/${first} của cùng nút.`,
          );
        } else {
          seen.set(template.code, templateIndex);
        }
      });
    }
  });

  if (
    typeof parsed.startNode === 'string' &&
    nodes &&
    !errors.has('/startNode') &&
    !nodeCodes.has(parsed.startNode)
  ) {
    errors.add(
      '/startNode',
      `Nút bắt đầu "${parsed.startNode}" không có trong danh sách nút.`,
    );
  }

  const conditionCodes = new Map<string, string>();
  const edges = Array.isArray(parsed.edges)
    ? (parsed.edges as unknown[])
    : null;
  edges?.slice(0, WORKFLOW_LIMITS.maxEdges + 1).forEach((edge, index) => {
    if (!isRecord(edge)) return;
    const path = `/edges/${index}`;
    if (nodes) {
      (['from', 'to'] as const).forEach((end) => {
        const value = edge[end];
        if (
          typeof value === 'string' &&
          !errors.has(`${path}/${end}`) &&
          !nodeCodes.has(value)
        ) {
          errors.add(
            `${path}/${end}`,
            `Cạnh trỏ tới nút "${value}" không có trong danh sách nút.`,
          );
        }
      });
    }
    const condition = edge.condition;
    const conditionCode = isRecord(condition) ? condition.code : undefined;
    const codePath = `${path}/condition/code`;
    if (typeof conditionCode === 'string' && !errors.has(codePath)) {
      const first = conditionCodes.get(conditionCode);
      if (first !== undefined) {
        errors.add(
          codePath,
          `Mã điều kiện "${conditionCode}" trùng với ${first}.`,
        );
      } else {
        conditionCodes.set(conditionCode, codePath);
      }
    }
  });
};

const normalizeNode = (node: WorkflowNodeInput): WorkflowNode => ({
  code: node.code,
  title: node.title,
  kind: node.kind,
  ...(node.stage !== undefined ? { stage: node.stage } : {}),
  ...(node.goal !== undefined ? { goal: node.goal } : {}),
  steps: node.steps ?? [],
  templates: (node.templates ?? []).map((template) => ({
    code: template.code,
    ...(template.title !== undefined ? { title: template.title } : {}),
    text: template.text,
    placeholders: template.placeholders ?? [],
  })),
  ...(node.notes !== undefined ? { notes: node.notes } : {}),
  situations: node.situations ?? [],
  ...(node.dayOffset !== undefined ? { dayOffset: node.dayOffset } : {}),
  ...(node.channel !== undefined ? { channel: node.channel } : {}),
});

/**
 * Chuẩn hóa file nhập thành đồ thị lưu: danh sách thiếu thành mảng rỗng, `order` mặc định là vị trí cạnh,
 * thiếu `condition.code` thì sinh `<from>#c<n>`. `n` tăng theo từng nút nguồn và bỏ qua số đã bị mã khai báo
 * tường minh chiếm, để mã sinh ra không bao giờ đụng mã người dùng đặt.
 */
export const normalizeWorkflowGraph = (
  file: Pick<CareWorkflowFile, 'startNode' | 'nodes' | 'edges'>,
): WorkflowGraph => {
  const usedConditionCodes = new Set(
    file.edges.flatMap((edge) =>
      edge.condition?.code ? [edge.condition.code] : [],
    ),
  );
  const counters = new Map<string, number>();
  const edges = file.edges.map(
    (edge: WorkflowEdgeInput, index): WorkflowEdge => {
      if (!edge.condition) {
        return {
          from: edge.from,
          to: edge.to,
          label: edge.label,
          order: edge.order ?? index,
        };
      }
      let code = edge.condition.code;
      if (!code) {
        let n = counters.get(edge.from) ?? 0;
        do {
          n += 1;
          code = `${edge.from}#c${n}`;
        } while (usedConditionCodes.has(code));
        counters.set(edge.from, n);
        usedConditionCodes.add(code);
      }
      return {
        from: edge.from,
        to: edge.to,
        label: edge.label,
        order: edge.order ?? index,
        condition: {
          code,
          text: edge.condition.text,
          ...(edge.condition.afterMinutes !== undefined
            ? { afterMinutes: edge.condition.afterMinutes }
            : {}),
          ...(edge.condition.afterDays !== undefined
            ? { afterDays: edge.condition.afterDays }
            : {}),
        },
      };
    },
  );
  return {
    startNode: file.startNode,
    nodes: file.nodes.map(normalizeNode),
    edges,
  };
};

/** Cảnh báo không chặn: nút mồ côi, không có END hay GOAL, MEETING không có cạnh đi ra. */
export const buildWorkflowWarnings = (
  graph: WorkflowGraph,
): WorkflowWarning[] => {
  const warnings: WorkflowWarning[] = [];
  const reachable = reachableFromStart(graph);
  graph.nodes.forEach((node, index) => {
    if (!reachable.has(node.code)) {
      warnings.push({
        path: `/nodes/${index}`,
        code: WorkflowWarningCode.ORPHAN_NODE,
        message: `Nút "${node.code}" không tới được từ nút bắt đầu "${graph.startNode}".`,
      });
    }
    if (
      node.kind === 'MEETING' &&
      !graph.edges.some((edge) => edge.from === node.code)
    ) {
      warnings.push({
        path: `/nodes/${index}`,
        code: WorkflowWarningCode.MEETING_WITHOUT_EXIT,
        message: `Nút gặp mặt "${node.code}" chưa có cạnh đi ra.`,
      });
    }
  });
  if (
    !graph.nodes.some((node) => node.kind === 'END' || node.kind === 'GOAL')
  ) {
    warnings.push({
      path: '/nodes',
      code: WorkflowWarningCode.NO_TERMINAL_NODE,
      message: 'Workflow không có nút kết thúc (END) hoặc mục tiêu (GOAL).',
    });
  }
  return warnings;
};

const unsupported = (message: string): ValidationResult => ({
  ok: false,
  code: 'WORKFLOW_FORMAT_UNSUPPORTED',
  httpStatus: 415,
  errors: [{ path: '', message }],
  hint: FORMAT_UNSUPPORTED_HINT,
});

const invalid = (
  errors: ValidationError[],
  warnings?: WorkflowWarning[],
): ValidationResult => ({
  ok: false,
  code: 'WORKFLOW_VALIDATION_FAILED',
  httpStatus: 422,
  errors,
  ...(warnings && warnings.length > 0 ? { warnings } : {}),
});

/**
 * Cảnh báo "best effort" khi file ĐÃ có lỗi chặn: người dùng thấy luôn nút mồ côi để sửa một lượt,
 * khỏi tải lại nhiều lần. Chỉ dùng phần đọc được (mã nút duy nhất đầu tiên, cạnh có đủ hai đầu), còn lại bỏ qua.
 */
const bestEffortWarnings = (
  parsed: Record<string, unknown>,
): WorkflowWarning[] => {
  if (
    !Array.isArray(parsed.nodes) ||
    !Array.isArray(parsed.edges) ||
    typeof parsed.startNode !== 'string'
  ) {
    return [];
  }
  const nodes: WorkflowNode[] = [];
  const seen = new Set<string>();
  parsed.nodes.slice(0, WORKFLOW_LIMITS.maxNodes).forEach((node) => {
    if (!isRecord(node) || typeof node.code !== 'string') return;
    if (seen.has(node.code)) return;
    seen.add(node.code);
    nodes.push({
      code: node.code,
      title: typeof node.title === 'string' ? node.title : '',
      kind: (NODE_KINDS as readonly unknown[]).includes(node.kind)
        ? (node.kind as WorkflowNode['kind'])
        : 'TASK',
      steps: [],
      templates: [],
      situations: [],
    });
  });
  const edges: WorkflowEdge[] = parsed.edges
    .slice(0, WORKFLOW_LIMITS.maxEdges)
    .flatMap((edge, index) =>
      isRecord(edge) &&
      typeof edge.from === 'string' &&
      typeof edge.to === 'string' &&
      seen.has(edge.from) &&
      seen.has(edge.to)
        ? [{ from: edge.from, to: edge.to, label: '', order: index }]
        : [],
    );
  return seen.has(parsed.startNode)
    ? buildWorkflowWarnings({ startNode: parsed.startNode, nodes, edges })
    : [];
};

/**
 * Kiểm một file JSON dạng chữ. `fileName` chỉ để từ chối đuôi rõ ràng không phải JSON (.html, .docx...).
 * Quá 2 MB trả 422 ở đây; ở tầng HTTP, file vượt giới hạn multipart bị chặn sớm hơn bằng 413.
 */
export const validateWorkflowFile = (
  text: string,
  fileName?: string,
): ValidationResult => {
  if (Buffer.byteLength(text, 'utf8') > WORKFLOW_LIMITS.maxFileBytes) {
    return invalid([{ path: '', message: 'File vượt quá 2 MB.' }]);
  }
  if (fileName && NON_JSON_EXTENSION.test(fileName)) {
    return unsupported(`File "${fileName}" không phải JSON.`);
  }
  const body = text.replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return unsupported(
      /^\s*</.test(body)
        ? 'Nội dung là HTML hoặc XML, không phải JSON.'
        : 'Nội dung không phải JSON hợp lệ (không đọc được).',
    );
  }
  if (!isRecord(parsed)) {
    return invalid([
      { path: '', message: 'Gốc của file phải là một đối tượng JSON.' },
    ]);
  }

  stripControlChars(parsed);
  const errors = new ErrorCollector();
  findForbiddenKeys(parsed, errors);
  validateAgainstSchema(
    getWorkflowSchema(),
    getWorkflowSchema(),
    parsed,
    '',
    errors,
  );
  checkGraphRules(parsed, errors);

  if (errors.list.length > 0) {
    return invalid(errors.list, bestEffortWarnings(parsed));
  }

  // Từ đây cấu trúc đã đúng theo schema nên ép kiểu an toàn rồi tính cảnh báo trên đồ thị đã chuẩn hóa.
  const file = parsed as unknown as CareWorkflowFile;
  return {
    ok: true,
    file,
    warnings: buildWorkflowWarnings(normalizeWorkflowGraph(file)),
  };
};
