/** Các loại hành động hàng loạt của thanh chọn nhiều (tách khỏi BulkActionBar.tsx để file đó chỉ export component). */
export type BulkKind = '' | 'CHANGE_STATUS' | 'ADD_TAGS' | 'ASSIGN' | 'DELETE' | 'EXPORT' | 'ASSIGN_WORKFLOW' | 'SET_WATCH';

/** Hai hành động workflow CSKH: mobile chỉ cần bấm chọn nhiều rồi gán/bật tắt watch nên chỉ hiện hai hành động này. */
export const WORKFLOW_BULK_KINDS: readonly BulkKind[] = ['ASSIGN_WORKFLOW', 'SET_WATCH'];
