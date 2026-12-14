import {
  findUnsupportedKeywords,
  type JsonSchemaRoot,
} from './json-schema-subset.validator';
import {
  buildWorkflowConversionPrompt,
  getWorkflowAssetText,
  getWorkflowSchema,
  WORKFLOW_ASSETS,
} from './workflow-assets';
import { reachableFromStart } from './workflow-engine';
import {
  normalizeWorkflowGraph,
  validateWorkflowFile,
} from './workflow-file.validator';
import {
  CONDITION_CODE_PATTERN,
  NODE_CODE_PATTERN,
  NODE_KINDS,
  WORKFLOW_CODE_PATTERN,
  WORKFLOW_LIMITS,
} from './workflow.constants';

describe('tài nguyên tải về của workflow (W0)', () => {
  it('file mẫu Simona qua kiểm tra: 71 nút, 91 cạnh, 0 lỗi, 0 cảnh báo, có MEETING, có vòng, mọi nút với tới được', () => {
    const result = validateWorkflowFile(
      getWorkflowAssetText('sample'),
      'care-workflow-simona.json',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    const graph = normalizeWorkflowGraph(result.file);
    expect(graph.nodes).toHaveLength(71);
    expect(graph.edges).toHaveLength(91);
    expect(graph.nodes.some((node) => node.kind === 'MEETING')).toBe(true);
    expect(reachableFromStart(graph).size).toBe(graph.nodes.length);
    const has = (from: string, to: string) =>
      graph.edges.some((edge) => edge.from === from && edge.to === to);
    expect(has('N25', 'N30') && has('N30', 'N25')).toBe(true);
  });

  it('file lỗi mẫu báo đúng: mã trùng, cạnh trỏ sai (lỗi chặn) và nút mồ côi (cảnh báo)', () => {
    const result = validateWorkflowFile(getWorkflowAssetText('error-sample'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.httpStatus).toBe(422);
    expect(result.errors.map((error) => error.path).sort()).toEqual([
      '/edges/1/to',
      '/nodes/2/code',
    ]);
    expect(result.warnings?.map((warning) => warning.code)).toEqual([
      'ORPHAN_NODE',
    ]);
  });

  it('JSON Schema chỉ dùng từ khóa mà bộ kiểm hiểu (không có từ khóa bị bỏ lơ)', () => {
    expect(findUnsupportedKeywords(getWorkflowSchema())).toEqual([]);
  });

  it('hằng số giới hạn và mẫu mã khớp JSON Schema (một nguồn sự thật)', () => {
    const schema: JsonSchemaRoot = getWorkflowSchema();
    expect(schema.properties?.nodes.maxItems).toBe(WORKFLOW_LIMITS.maxNodes);
    expect(schema.properties?.edges.maxItems).toBe(WORKFLOW_LIMITS.maxEdges);
    expect(schema.description).toContain('2 MB');
    expect(schema.$defs?.nodeCode.pattern).toBe(NODE_CODE_PATTERN.source);
    expect(schema.$defs?.conditionCode.pattern).toBe(
      CONDITION_CODE_PATTERN.source,
    );
    expect(schema.$defs?.code.pattern).toBe(WORKFLOW_CODE_PATTERN.source);
    expect(schema.$defs?.node.properties?.kind.enum).toEqual([...NODE_KINDS]);
  });

  it('có đủ ba tài nguyên tải về và file nào cũng đọc được', () => {
    expect(WORKFLOW_ASSETS.map((asset) => asset.key)).toEqual([
      'schema',
      'sample',
      'error-sample',
    ]);
    WORKFLOW_ASSETS.forEach((asset) => {
      expect(() => JSON.parse(getWorkflowAssetText(asset.key))).not.toThrow();
    });
  });

  it('prompt chuyển đổi nhắc đủ các điều bắt buộc và lấy số liệu từ schema', () => {
    const prompt = buildWorkflowConversionPrompt();
    [
      'MEETING',
      'KHÔNG BỊA',
      'Chỗ không chắc',
      'vòng',
      'startNode',
      'code',
    ].forEach((phrase) => {
      expect(prompt.toLowerCase()).toContain(phrase.toLowerCase());
    });
    expect(prompt).toContain(NODE_KINDS.join(', '));
    expect(prompt).toContain('200 nút, 500 cạnh');
    expect(prompt).toContain('2 MB');
    expect(prompt).toContain('```json');
  });
});
