/**
 * Bộ kiểm JSON Schema tối giản, chỉ hiểu đúng tập từ khóa mà `care-workflow.schema.json` dùng.
 *
 * Lý do tự viết thay vì thêm ajv: ajv chưa là dependency trực tiếp của BE, còn ở đây cần hai thứ ajv không cho sẵn:
 * thông điệp tiếng Việt kèm đường dẫn JSON pointer đúng như prototype, và giới hạn số lỗi trả về.
 * Đổi lại, file schema phải giữ trong tập từ khóa này; `SUPPORTED_KEYWORDS` cùng test
 * `workflow-assets.spec.ts` báo ngay nếu ai đó thêm từ khóa mà bộ kiểm chưa hiểu.
 */
import { FORBIDDEN_JSON_KEYS } from './workflow.constants';

export type JsonSchemaNode = {
  $ref?: string;
  type?: 'string' | 'integer' | 'array' | 'object';
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  required?: string[];
  properties?: Record<string, JsonSchemaNode>;
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
  description?: string;
  [key: string]: unknown;
};

export type JsonSchemaRoot = JsonSchemaNode & {
  $defs?: Record<string, JsonSchemaNode>;
};

/** Từ khóa bộ kiểm hiểu được (cộng các từ khóa chỉ để mô tả). */
export const SUPPORTED_KEYWORDS: ReadonlySet<string> = new Set([
  '$schema',
  '$id',
  '$defs',
  '$ref',
  'title',
  'description',
  'type',
  'const',
  'enum',
  'pattern',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'required',
  'properties',
  'additionalProperties',
  'items',
]);

export interface SchemaIssueSink {
  add(path: string, message: string): void;
}

/** Escape một đoạn JSON pointer (RFC 6901). */
export const pointerSegment = (key: string | number): string =>
  String(key).replace(/~/g, '~0').replace(/\//g, '~1');

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Duyệt cây schema, trả về từ khóa lạ (đường dẫn kèm tên). Dùng trong test để khóa tập từ khóa.
 * Khóa con của `properties` và `$defs` là tên trường, không phải từ khóa nên không bị kiểm.
 */
export const findUnsupportedKeywords = (
  schema: JsonSchemaNode,
  path = '',
): string[] => {
  const found: string[] = [];
  Object.entries(schema).forEach(([key, value]) => {
    if (!SUPPORTED_KEYWORDS.has(key)) found.push(`${path}/${key}`);
    if ((key === 'properties' || key === '$defs') && isRecord(value)) {
      Object.entries(value).forEach(([name, child]) => {
        found.push(
          ...findUnsupportedKeywords(
            child as JsonSchemaNode,
            `${path}/${key}/${name}`,
          ),
        );
      });
    } else if (key === 'items' && isRecord(value)) {
      found.push(
        ...findUnsupportedKeywords(value as JsonSchemaNode, `${path}/items`),
      );
    }
  });
  return found;
};

/** Giải `$ref` dạng `#/$defs/<tên>`; dạng khác là lỗi cấu hình schema nên ném ngay. */
const resolveRef = (root: JsonSchemaRoot, ref: string): JsonSchemaNode => {
  const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref);
  const target = match ? root.$defs?.[match[1]] : undefined;
  if (!target) throw new Error(`Schema workflow: $ref không giải được: ${ref}`);
  return target;
};

/**
 * Gộp node với đích `$ref`: ràng buộc lấy từ đích, `description` ưu tiên của đích
 * vì đó là nơi nêu định dạng mẫu (ví dụ "N01") để đưa vào thông điệp lỗi.
 */
const dereference = (
  root: JsonSchemaRoot,
  node: JsonSchemaNode,
): JsonSchemaNode => {
  if (!node.$ref) return node;
  const target = dereference(root, resolveRef(root, node.$ref));
  return {
    ...node,
    ...target,
    $ref: undefined,
    description: target.description ?? node.description,
  };
};

const isBlank = (value: string): boolean => value.trim() === '';

const describeRange = (node: JsonSchemaNode): string =>
  `Phải là số nguyên từ ${node.minimum ?? 'âm vô cực'} đến ${node.maximum ?? 'vô cực'}.`;

/**
 * Kiểm `value` theo `schema`, ghi lỗi vào `sink`. Độ sâu bị chính schema chặn (nút, mẫu tin, điều kiện)
 * nên đệ quy an toàn; mảng chỉ duyệt tối đa `maxItems + 1` phần tử để file khổng lồ không tốn CPU.
 */
export const validateAgainstSchema = (
  root: JsonSchemaRoot,
  rawNode: JsonSchemaNode,
  value: unknown,
  path: string,
  sink: SchemaIssueSink,
): void => {
  const node = dereference(root, rawNode);

  if ('const' in node) {
    if (value !== node.const) {
      sink.add(path, `Phải bằng ${JSON.stringify(node.const)}.`);
    }
    return;
  }
  if (node.enum) {
    if (!node.enum.includes(value)) {
      sink.add(path, `Phải là một trong: ${node.enum.join(', ')}.`);
    }
    return;
  }

  switch (node.type) {
    case 'string': {
      if (typeof value !== 'string') {
        sink.add(path, 'Phải là chuỗi chữ.');
        return;
      }
      if ((node.minLength ?? 0) >= 1 && isBlank(value)) {
        sink.add(path, 'Không được để trống.');
        return;
      }
      if (node.maxLength !== undefined && value.length > node.maxLength) {
        sink.add(path, `Dài quá ${node.maxLength} ký tự.`);
        return;
      }
      if (node.pattern && !new RegExp(node.pattern).test(value)) {
        sink.add(path, node.description ?? 'Sai định dạng.');
      }
      return;
    }
    case 'integer': {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        (node.minimum !== undefined && value < node.minimum) ||
        (node.maximum !== undefined && value > node.maximum)
      ) {
        sink.add(path, describeRange(node));
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        sink.add(path, 'Phải là danh sách.');
        return;
      }
      if (node.minItems !== undefined && value.length < node.minItems) {
        sink.add(path, `Cần ít nhất ${node.minItems} mục.`);
      }
      if (node.maxItems !== undefined && value.length > node.maxItems) {
        sink.add(
          path,
          `Tối đa ${node.maxItems} mục (file có ${value.length}).`,
        );
      }
      if (node.items) {
        const itemSchema = node.items;
        const limit = (node.maxItems ?? value.length) + 1;
        value
          .slice(0, limit)
          .forEach((item, index) =>
            validateAgainstSchema(
              root,
              itemSchema,
              item,
              `${path}/${index}`,
              sink,
            ),
          );
      }
      return;
    }
    case 'object': {
      if (!isRecord(value)) {
        sink.add(path, 'Phải là một đối tượng.');
        return;
      }
      const properties = node.properties ?? {};
      (node.required ?? []).forEach((key) => {
        if (value[key] === undefined) {
          sink.add(`${path}/${pointerSegment(key)}`, 'Bắt buộc phải có.');
        }
      });
      Object.keys(value).forEach((key) => {
        // Khóa nguy hiểm đã được quét riêng ở bước trước, không báo trùng thành "trường lạ".
        if (FORBIDDEN_JSON_KEYS.includes(key)) return;
        const child = Object.prototype.hasOwnProperty.call(properties, key)
          ? properties[key]
          : undefined;
        if (!child) {
          if (node.additionalProperties === false) {
            sink.add(
              `${path}/${pointerSegment(key)}`,
              `Trường "${key}" không có trong định dạng.`,
            );
          }
          return;
        }
        if (value[key] === undefined) return;
        validateAgainstSchema(
          root,
          child,
          value[key],
          `${path}/${pointerSegment(key)}`,
          sink,
        );
      });
      return;
    }
    default:
  }
};
