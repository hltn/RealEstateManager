import { describe, expect, it } from 'vitest';
import { WORKFLOW_ASSET_URLS, WORKFLOW_CONVERSION_PROMPT } from './conversionPrompt';
import { reachableFromStart } from './engine';
import { normalizeWorkflowGraph, validateWorkflowFile, WORKFLOW_FIELD_KEYS } from './validateWorkflowFile';

// `?raw` đọc nguyên văn file ở public/ (đúng nội dung người dùng tải về) mà không cần kiểu của Node.
import schemaRaw from '../../../../public/care-workflow.schema.json?raw';
import errorSampleRaw from '../../../../public/samples/care-workflow-loi.json?raw';
import simonaRaw from '../../../../public/samples/care-workflow-simona.json?raw';

const publicFile = (name: string): string => ({ 'care-workflow.schema.json': schemaRaw, 'samples/care-workflow-loi.json': errorSampleRaw, 'samples/care-workflow-simona.json': simonaRaw })[name] as string;

describe('tài nguyên tải về của màn upload workflow', () => {
  it('file mẫu Simona qua kiểm tra: 0 lỗi, 0 cảnh báo, có nút MEETING, có vòng, mọi nút với tới được', () => {
    const result = validateWorkflowFile(publicFile('samples/care-workflow-simona.json'), 'care-workflow-simona.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    const graph = normalizeWorkflowGraph(result.file);
    expect(graph.nodes.length).toBeGreaterThanOrEqual(54);
    expect(graph.nodes.some((node) => node.kind === 'MEETING')).toBe(true);
    expect(reachableFromStart(graph).size).toBe(graph.nodes.length);
    // Có vòng: ví dụ Trường hợp 1 <-> Trường hợp 2.
    const has = (from: string, to: string) => graph.edges.some((edge) => edge.from === from && edge.to === to);
    expect(has('N25', 'N30') && has('N30', 'N25')).toBe(true);
  });

  it('file lỗi mẫu báo đúng: mã trùng, cạnh trỏ sai (lỗi chặn) và nút mồ côi (cảnh báo)', () => {
    const result = validateWorkflowFile(publicFile('samples/care-workflow-loi.json'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.httpStatus).toBe(422);
    expect(result.errors.map((error) => error.path).sort()).toEqual(['/edges/1/to', '/nodes/2/code']);
    expect(result.warnings?.map((warning) => warning.code)).toEqual(['ORPHAN_NODE']);
  });

  it('JSON Schema khớp danh sách trường của validator (một nguồn sự thật)', () => {
    const schema = JSON.parse(publicFile('care-workflow.schema.json'));
    const keys = (value: Record<string, unknown>) => Object.keys(value).sort();
    expect(keys(schema.properties)).toEqual([...WORKFLOW_FIELD_KEYS.file].sort());
    expect(keys(schema.$defs.node.properties)).toEqual([...WORKFLOW_FIELD_KEYS.node].sort());
    expect(keys(schema.$defs.node.properties.templates.items.properties)).toEqual([...WORKFLOW_FIELD_KEYS.template].sort());
    expect(keys(schema.$defs.edge.properties)).toEqual([...WORKFLOW_FIELD_KEYS.edge].sort());
    expect(keys(schema.$defs.edge.properties.condition.properties)).toEqual([...WORKFLOW_FIELD_KEYS.condition].sort());
    expect(schema.$defs.node.properties.kind.enum).toEqual(['TASK', 'CALL', 'DECISION', 'GOAL', 'END', 'REST', 'MEETING']);
  });

  it('prompt chuyển đổi nhắc đủ các điều bắt buộc của spec', () => {
    ['MEETING', 'Không bịa', 'KHÔNG BỊA', 'Chỗ không chắc', 'vòng', 'startNode', 'code'].forEach((phrase) => {
      expect(WORKFLOW_CONVERSION_PROMPT.toLowerCase()).toContain(phrase.toLowerCase());
    });
    expect(WORKFLOW_ASSET_URLS.schema.endsWith('care-workflow.schema.json')).toBe(true);
  });
});
