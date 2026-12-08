/**
 * Kiểm tra file JSON workflow — hàm thuần mô phỏng đúng luật backend (spec 03 §3.2).
 *
 * [Prototype] App chính kiểm bằng JSON Schema + luật nghiệp vụ ở backend; prototype chạy cùng luật trên trình duyệt để
 * màn báo lỗi hiển thị y hệt (cùng đường dẫn JSON pointer, cùng thông điệp).
 *
 * Kết quả: `ok:true` kèm file đã gõ kiểu + cảnh báo (không chặn), hoặc `ok:false` kèm mã lỗi:
 *   - 415 `WORKFLOW_FORMAT_UNSUPPORTED`: không phải JSON (HTML, Word, JSON hỏng) -> gợi ý chuyển sang JSON.
 *   - 422 `WORKFLOW_VALIDATION_FAILED`: là JSON nhưng sai luật -> danh sách lỗi theo đường dẫn.
 */
import { reachableFromStart } from './engine';
import {
  NODE_KINDS,
  CONDITION_CODE_PATTERN,
  NODE_CODE_PATTERN,
  WORKFLOW_CODE_PATTERN,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  type CareWorkflowFile,
  type NodeKind,
  type ValidationError,
  type ValidationResult,
  type WorkflowEdge,
  type WorkflowEdgeInput,
  type WorkflowNode,
  type WorkflowNodeInput,
  type WorkflowWarning,
} from './types';

/** Gợi ý hiển thị cùng lỗi 415. */
export const FORMAT_UNSUPPORTED_HINT = 'Hệ thống chỉ nhận file JSON theo hướng dẫn. Hãy chuyển tài liệu sang JSON (dùng prompt mẫu để nhờ AI chuyển) rồi tải lên lại.';

/** Số lỗi tối đa trả về — file hỏng nặng không được làm màn lỗi dài vô tận. */
const MAX_ERRORS = 100;

/** Độ dài tối đa từng trường chữ (spec: "độ dài từng trường"). */
const LIMITS = {
  name: 200,
  description: 2000,
  title: 200,
  stage: 100,
  goal: 2000,
  step: 2000,
  steps: 50,
  templates: 20,
  templateText: 4000,
  placeholder: 120,
  templateTitle: 200,
  placeholders: 20,
  notes: 4000,
  situation: 2000,
  situations: 50,
  channel: 40,
  label: 200,
  conditionText: 500,
} as const;

const FILE_KEYS = ['schemaVersion', 'name', 'description', 'startNode', 'nodes', 'edges'];
const NODE_KEYS = ['code', 'title', 'kind', 'stage', 'goal', 'steps', 'templates', 'notes', 'situations', 'dayOffset', 'channel'];
const TEMPLATE_KEYS = ['code', 'title', 'text', 'placeholders'];
const EDGE_KEYS = ['from', 'to', 'label', 'order', 'condition'];
const CONDITION_KEYS = ['code', 'text', 'afterMinutes', 'afterDays'];
const FORBIDDEN_KEYS = ['__proto__', 'constructor'];

/** Danh sách trường cho phép — test đối chiếu với `public/care-workflow.schema.json` để 2 nguồn không lệch nhau. */
export const WORKFLOW_FIELD_KEYS = { file: FILE_KEYS, node: NODE_KEYS, template: TEMPLATE_KEYS, edge: EDGE_KEYS, condition: CONDITION_KEYS } as const;

/** Escape 1 đoạn JSON pointer (RFC 6901). */
const seg = (key: string | number): string => String(key).replace(/~/g, '~0').replace(/\//g, '~1');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

class ErrorCollector {
  readonly list: ValidationError[] = [];
  add(path: string, message: string): void {
    if (this.list.length < MAX_ERRORS) this.list.push({ path, message });
    else if (this.list.length === MAX_ERRORS) this.list.push({ path: '', message: `Còn nhiều lỗi khác — sửa các lỗi trên rồi tải lại để xem tiếp (chỉ hiện ${MAX_ERRORS} lỗi đầu).` });
  }
}

/**
 * Duyệt toàn bộ cây JSON tìm khóa nguy hiểm. Dùng vòng lặp + ngăn xếp (không đệ quy) vì file có thể lồng sâu bất thường.
 * `JSON.parse` tạo `__proto__` thành khóa sở hữu bình thường nên `Object.keys` thấy được.
 */
const findForbiddenKeys = (root: unknown, errors: ErrorCollector): void => {
  const stack: { value: unknown; path: string }[] = [{ value: root, path: '' }];
  while (stack.length > 0) {
    const { value, path } = stack.pop() as { value: unknown; path: string };
    if (Array.isArray(value)) {
      value.forEach((item, index) => stack.push({ value: item, path: `${path}/${index}` }));
    } else if (isRecord(value)) {
      Object.keys(value).forEach((key) => {
        if (FORBIDDEN_KEYS.includes(key)) errors.add(`${path}/${seg(key)}`, `Khóa "${key}" không được phép.`);
        stack.push({ value: value[key], path: `${path}/${seg(key)}` });
      });
    }
  }
};

const rejectUnknownKeys = (obj: Record<string, unknown>, allowed: readonly string[], path: string, errors: ErrorCollector): void => {
  Object.keys(obj).forEach((key) => {
    if (!allowed.includes(key) && !FORBIDDEN_KEYS.includes(key)) errors.add(`${path}/${seg(key)}`, `Trường "${key}" không có trong định dạng.`);
  });
};

const checkString = (value: unknown, path: string, max: number, errors: ErrorCollector, options: { required?: boolean; allowEmpty?: boolean } = {}): void => {
  if (value === undefined) {
    if (options.required) errors.add(path, 'Bắt buộc phải có.');
    return;
  }
  if (typeof value !== 'string') return void errors.add(path, 'Phải là chuỗi chữ.');
  if (!options.allowEmpty && value.trim() === '') errors.add(path, 'Không được để trống.');
  else if (value.length > max) errors.add(path, `Dài quá ${max} ký tự.`);
};

const checkInt = (value: unknown, path: string, min: number, max: number, errors: ErrorCollector): void => {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) errors.add(path, `Phải là số nguyên từ ${min} đến ${max}.`);
};

const checkStringList = (value: unknown, path: string, maxItems: number, maxLength: number, errors: ErrorCollector): void => {
  if (value === undefined) return;
  if (!Array.isArray(value)) return void errors.add(path, 'Phải là danh sách.');
  if (value.length > maxItems) errors.add(path, `Tối đa ${maxItems} mục.`);
  value.forEach((item, index) => checkString(item, `${path}/${index}`, maxLength, errors, { required: true }));
};

const GENERIC_CODE_RULE = { pattern: WORKFLOW_CODE_PATTERN, message: 'Mã chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang (1–40 ký tự).' };
const NODE_CODE_RULE = { pattern: NODE_CODE_PATTERN, message: 'Mã nút phải dạng N01, N02... (N001 nếu có từ 100 nút), đánh số theo thứ tự đọc.' };
const CONDITION_CODE_RULE = { pattern: CONDITION_CODE_PATTERN, message: 'Mã điều kiện phải dạng <mã nút>#<tên>, ví dụ N03#khong (tên viết thường, không dấu, không cách).' };

const checkCode = (value: unknown, path: string, errors: ErrorCollector, rule = GENERIC_CODE_RULE): value is string => {
  if (typeof value !== 'string') {
    errors.add(path, value === undefined ? 'Bắt buộc phải có.' : 'Mã phải là chuỗi chữ.');
    return false;
  }
  if (!rule.pattern.test(value)) {
    errors.add(path, rule.message);
    return false;
  }
  return true;
};

/** Kiểm cấu trúc 1 nút (kiểu từng trường, trường lạ); trả mã nút nếu đọc được để kiểm trùng ở bước sau. */
const checkNode = (raw: unknown, path: string, errors: ErrorCollector): string | null => {
  if (!isRecord(raw)) {
    errors.add(path, 'Mỗi nút phải là một đối tượng.');
    return null;
  }
  rejectUnknownKeys(raw, NODE_KEYS, path, errors);
  const hasCode = checkCode(raw.code, `${path}/code`, errors, NODE_CODE_RULE);
  checkString(raw.title, `${path}/title`, LIMITS.title, errors, { required: true });
  if (typeof raw.kind !== 'string' || !NODE_KINDS.includes(raw.kind as NodeKind)) {
    errors.add(`${path}/kind`, `Loại nút phải là một trong: ${NODE_KINDS.join(', ')}.`);
  }
  checkString(raw.stage, `${path}/stage`, LIMITS.stage, errors);
  checkString(raw.goal, `${path}/goal`, LIMITS.goal, errors, { allowEmpty: true });
  checkString(raw.notes, `${path}/notes`, LIMITS.notes, errors, { allowEmpty: true });
  checkString(raw.channel, `${path}/channel`, LIMITS.channel, errors);
  checkStringList(raw.steps, `${path}/steps`, LIMITS.steps, LIMITS.step, errors);
  checkStringList(raw.situations, `${path}/situations`, LIMITS.situations, LIMITS.situation, errors);
  checkInt(raw.dayOffset, `${path}/dayOffset`, 0, 3650, errors);
  if (raw.templates !== undefined) {
    if (!Array.isArray(raw.templates)) errors.add(`${path}/templates`, 'Phải là danh sách.');
    else {
      if (raw.templates.length > LIMITS.templates) errors.add(`${path}/templates`, `Tối đa ${LIMITS.templates} mẫu tin.`);
      const seen = new Map<string, number>();
      raw.templates.forEach((template, index) => {
        const templatePath = `${path}/templates/${index}`;
        if (!isRecord(template)) return errors.add(templatePath, 'Mỗi mẫu tin phải là một đối tượng.');
        rejectUnknownKeys(template, TEMPLATE_KEYS, templatePath, errors);
        if (checkCode(template.code, `${templatePath}/code`, errors)) {
          const first = seen.get(template.code);
          if (first !== undefined) errors.add(`${templatePath}/code`, `Mã mẫu tin trùng với /templates/${first} của cùng nút.`);
          else seen.set(template.code, index);
        }
        checkString(template.title, `${templatePath}/title`, LIMITS.templateTitle, errors);
        checkString(template.text, `${templatePath}/text`, LIMITS.templateText, errors, { required: true });
        if (template.placeholders !== undefined) checkStringList(template.placeholders, `${templatePath}/placeholders`, LIMITS.placeholders, LIMITS.placeholder, errors);
      });
    }
  }
  return hasCode ? (raw.code as string) : null;
};

/** Kiểm cấu trúc 1 cạnh; trả mã điều kiện (nếu có) để kiểm trùng toàn workflow. */
const checkEdge = (raw: unknown, path: string, errors: ErrorCollector): string | null => {
  if (!isRecord(raw)) {
    errors.add(path, 'Mỗi cạnh phải là một đối tượng.');
    return null;
  }
  rejectUnknownKeys(raw, EDGE_KEYS, path, errors);
  checkString(raw.from, `${path}/from`, 40, errors, { required: true });
  checkString(raw.to, `${path}/to`, 40, errors, { required: true });
  checkString(raw.label, `${path}/label`, LIMITS.label, errors, { required: true });
  checkInt(raw.order, `${path}/order`, 0, 100000, errors);
  if (raw.condition === undefined) return null;
  const conditionPath = `${path}/condition`;
  if (!isRecord(raw.condition)) {
    errors.add(conditionPath, 'Điều kiện phải là một đối tượng.');
    return null;
  }
  rejectUnknownKeys(raw.condition, CONDITION_KEYS, conditionPath, errors);
  checkString(raw.condition.text, `${conditionPath}/text`, LIMITS.conditionText, errors, { required: true });
  checkInt(raw.condition.afterMinutes, `${conditionPath}/afterMinutes`, 0, 525600, errors);
  checkInt(raw.condition.afterDays, `${conditionPath}/afterDays`, 0, 3650, errors);
  if (raw.condition.code === undefined) return null;
  return checkCode(raw.condition.code, `${conditionPath}/code`, errors, CONDITION_CODE_RULE) ? raw.condition.code : null;
};

/** Chuẩn hóa nút nhập -> nút lưu (mảng thiếu thành rỗng). */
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
 * Chuẩn hóa cạnh nhập -> cạnh lưu: `order` mặc định = vị trí trong file; thiếu `condition.code` thì sinh `<from>#c<n>`
 * (n tăng dần theo từng nút nguồn, bỏ qua số đã bị mã khai báo tường minh chiếm để không đụng trùng).
 */
export const normalizeWorkflowGraph = (file: Pick<CareWorkflowFile, 'startNode' | 'nodes' | 'edges'>): { startNode: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] } => {
  const usedConditionCodes = new Set(file.edges.flatMap((edge) => (edge.condition?.code ? [edge.condition.code] : [])));
  const counters = new Map<string, number>();
  const edges = file.edges.map((edge: WorkflowEdgeInput, index): WorkflowEdge => {
    if (!edge.condition) return { from: edge.from, to: edge.to, label: edge.label, order: edge.order ?? index };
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
        ...(edge.condition.afterMinutes !== undefined ? { afterMinutes: edge.condition.afterMinutes } : {}),
        ...(edge.condition.afterDays !== undefined ? { afterDays: edge.condition.afterDays } : {}),
      },
    };
  });
  return { startNode: file.startNode, nodes: file.nodes.map(normalizeNode), edges };
};

/** Cảnh báo không chặn (spec 3.2): nút mồ côi, không có END/GOAL, MEETING không có cạnh ra. */
export const buildWorkflowWarnings = (graph: { startNode: string; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[] }): WorkflowWarning[] => {
  const warnings: WorkflowWarning[] = [];
  const reachable = reachableFromStart({ startNode: graph.startNode, nodes: [...graph.nodes], edges: [...graph.edges] });
  graph.nodes.forEach((node, index) => {
    if (!reachable.has(node.code)) {
      warnings.push({ path: `/nodes/${index}`, code: 'ORPHAN_NODE', message: `Nút "${node.code}" không tới được từ nút bắt đầu "${graph.startNode}".` });
    }
    if (node.kind === 'MEETING' && !graph.edges.some((edge) => edge.from === node.code)) {
      warnings.push({ path: `/nodes/${index}`, code: 'MEETING_WITHOUT_EXIT', message: `Nút gặp mặt "${node.code}" chưa có cạnh đi ra.` });
    }
  });
  if (!graph.nodes.some((node) => node.kind === 'END' || node.kind === 'GOAL')) {
    warnings.push({ path: '/nodes', code: 'NO_TERMINAL_NODE', message: 'Workflow không có nút kết thúc (END) hoặc mục tiêu (GOAL).' });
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

const invalid = (errors: ValidationError[], warnings?: WorkflowWarning[]): ValidationResult => ({
  ok: false,
  code: 'WORKFLOW_VALIDATION_FAILED',
  httpStatus: 422,
  errors,
  ...(warnings && warnings.length > 0 ? { warnings } : {}),
});

/**
 * Cảnh báo "best effort" khi file ĐÃ có lỗi chặn: người dùng thấy luôn cả nút mồ côi để sửa một lượt, khỏi tải lại nhiều lần.
 * Chỉ dùng các nút/cạnh đọc được (mã nút duy nhất đầu tiên, cạnh có cả 2 đầu tồn tại); mọi bất thường khác bỏ qua.
 */
const bestEffortWarnings = (parsed: Record<string, unknown>): WorkflowWarning[] => {
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges) || typeof parsed.startNode !== 'string') return [];
  const nodes: WorkflowNode[] = [];
  const seen = new Set<string>();
  parsed.nodes.forEach((node) => {
    if (!isRecord(node) || typeof node.code !== 'string' || seen.has(node.code)) return;
    seen.add(node.code);
    nodes.push({ code: node.code, title: String(node.title ?? ''), kind: NODE_KINDS.includes(node.kind as NodeKind) ? (node.kind as NodeKind) : 'TASK', steps: [], templates: [], situations: [] });
  });
  const edges: WorkflowEdge[] = parsed.edges.flatMap((edge, index) =>
    isRecord(edge) && typeof edge.from === 'string' && typeof edge.to === 'string' && seen.has(edge.from) && seen.has(edge.to)
      ? [{ from: edge.from, to: edge.to, label: '', order: index }]
      : [],
  );
  return seen.has(parsed.startNode) ? buildWorkflowWarnings({ startNode: parsed.startNode, nodes, edges }) : [];
};

/** Kiểm 1 file JSON dạng chữ. `fileName` chỉ dùng để từ chối đuôi rõ ràng không phải JSON (.html, .docx...). */
export const validateWorkflowFile = (text: string, fileName?: string): ValidationResult => {
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > WORKFLOW_LIMITS.maxFileBytes) return invalid([{ path: '', message: 'File vượt quá 2 MB.' }]);
  if (fileName && /\.(html?|docx?|pdf|txt|md|xlsx?)$/i.test(fileName)) return unsupported(`File "${fileName}" không phải JSON.`);
  const body = text.replace(/^﻿/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return unsupported(/^\s*</.test(body) ? 'Nội dung là HTML/XML, không phải JSON.' : 'Nội dung không phải JSON hợp lệ (không đọc được).');
  }
  if (!isRecord(parsed)) return invalid([{ path: '', message: 'Gốc của file phải là một đối tượng JSON.' }]);

  const errors = new ErrorCollector();
  findForbiddenKeys(parsed, errors);
  rejectUnknownKeys(parsed, FILE_KEYS, '', errors);

  if (parsed.schemaVersion !== WORKFLOW_SCHEMA_VERSION) errors.add('/schemaVersion', `schemaVersion phải bằng ${WORKFLOW_SCHEMA_VERSION}.`);
  checkString(parsed.name, '/name', LIMITS.name, errors, { required: true });
  checkString(parsed.description, '/description', LIMITS.description, errors, { allowEmpty: true });

  const nodeCodes = new Map<string, number>();
  const nodesOk = Array.isArray(parsed.nodes);
  if (!nodesOk) errors.add('/nodes', 'Phải là danh sách nút.');
  else {
    const nodes = parsed.nodes as unknown[];
    if (nodes.length === 0) errors.add('/nodes', 'Cần ít nhất 1 nút.');
    if (nodes.length > WORKFLOW_LIMITS.maxNodes) errors.add('/nodes', `Tối đa ${WORKFLOW_LIMITS.maxNodes} nút (file có ${nodes.length}).`);
    nodes.slice(0, WORKFLOW_LIMITS.maxNodes + 1).forEach((node, index) => {
      const code = checkNode(node, `/nodes/${index}`, errors);
      if (code === null) return;
      const first = nodeCodes.get(code);
      if (first !== undefined) errors.add(`/nodes/${index}/code`, `Mã "${code}" trùng với nút /nodes/${first}.`);
      else nodeCodes.set(code, index);
    });
  }

  if (typeof parsed.startNode !== 'string') errors.add('/startNode', parsed.startNode === undefined ? 'Bắt buộc phải có nút bắt đầu.' : 'Phải là chuỗi chữ.');
  else if (nodesOk && !nodeCodes.has(parsed.startNode)) errors.add('/startNode', `Nút bắt đầu "${parsed.startNode}" không có trong danh sách nút.`);

  const conditionCodes = new Map<string, string>();
  if (!Array.isArray(parsed.edges)) errors.add('/edges', 'Phải là danh sách cạnh.');
  else {
    const edges = parsed.edges as unknown[];
    if (edges.length > WORKFLOW_LIMITS.maxEdges) errors.add('/edges', `Tối đa ${WORKFLOW_LIMITS.maxEdges} cạnh (file có ${edges.length}).`);
    edges.slice(0, WORKFLOW_LIMITS.maxEdges + 1).forEach((edge, index) => {
      const path = `/edges/${index}`;
      const conditionCode = checkEdge(edge, path, errors);
      if (isRecord(edge) && nodesOk) {
        (['from', 'to'] as const).forEach((end) => {
          const value = edge[end];
          if (typeof value === 'string' && !nodeCodes.has(value)) errors.add(`${path}/${end}`, `Cạnh trỏ tới nút "${value}" không có trong danh sách nút.`);
        });
      }
      if (conditionCode !== null) {
        const first = conditionCodes.get(conditionCode);
        if (first !== undefined) errors.add(`${path}/condition/code`, `Mã điều kiện "${conditionCode}" trùng với ${first}.`);
        else conditionCodes.set(conditionCode, `${path}/condition/code`);
      }
    });
  }

  if (errors.list.length > 0) return invalid(errors.list, bestEffortWarnings(parsed));

  // Từ đây cấu trúc đã đúng -> ép kiểu an toàn rồi tính cảnh báo trên đồ thị đã chuẩn hóa.
  const file = parsed as unknown as CareWorkflowFile;
  return { ok: true, file, warnings: buildWorkflowWarnings(normalizeWorkflowGraph(file)) };
};
