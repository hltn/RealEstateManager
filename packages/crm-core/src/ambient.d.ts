// crm-core biên dịch KHÔNG có thư viện DOM (`lib: ["ES2023"]`, `types: []`) để trình biên dịch chặn window/document/localStorage/File.
// Các global chuẩn WinterCG mà mã còn dùng (có ở Node, Hermes/React Native và trình duyệt) được khai báo tối thiểu ở đây.
// File này chỉ nạp khi biên dịch riêng package (`tsc -p packages/crm-core`); app dùng lib DOM/RN thật của mình.
declare class AbortSignal {
  readonly aborted: boolean;
}
declare const crypto: { randomUUID?: () => string } | undefined;
declare function setTimeout(handler: () => void, timeoutMs?: number): number;
declare function clearTimeout(handle: number | undefined): void;
declare class URLSearchParams {
  constructor(init?: string);
  get(name: string): string | null;
  set(name: string, value: string): void;
  toString(): string;
}
