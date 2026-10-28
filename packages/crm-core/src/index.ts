/**
 * Điểm vào của `@stnd/crm-core`. Chỉ re-export phần dùng ở mọi nơi; module cụ thể import theo đường dẫn con
 * (vd `@stnd/crm-core/lib/phone`, `@stnd/crm-core/api/hooks`) để bundler tree-shaking tốt.
 */
export * from './config';
export * from './types/crm';
export * from './types/filters';
export * from './types/views';
