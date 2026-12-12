import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Modal } from '../ui/modal';
import { CHECKBOX_CLASS, FORM_LABEL_CLASS, MODAL_INPUT_CLASS } from '@crm/lib/uiClasses';
import { AGENT_SCOPES } from '../../types/agentCredential';
import type { AgentCredential, AgentScope } from '../../types/agentCredential';
import { SCOPE_INFO } from './aiTokenLabels';

const schema = z.object({
  name: z.string().trim().min(1, 'Nhập tên token').max(100, 'Tối đa 100 ký tự'),
  description: z.string().trim().max(500, 'Tối đa 500 ký tự'),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1, 'Chọn ít nhất một quyền'),
  expiresOn: z.string(),
});
export type AiTokenFormData = z.infer<typeof schema>;

const CREATE_DEFAULTS: AiTokenFormData = { name: '', description: '', scopes: ['READ'], expiresOn: '' };

/** Hạn dùng chọn theo NGÀY, đặt cuối ngày theo giờ máy để "hết hạn ngày X" đúng nghĩa người dùng hiểu. */
export const expiryToIso = (expiresOn: string): string | undefined => (expiresOn ? new Date(`${expiresOn}T23:59:59`).toISOString() : undefined);

const isoToDateInput = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

interface Props {
  isOpen: boolean;
  /** Có giá trị = đang sửa token này; null = tạo mới. */
  editing: AgentCredential | null;
  isSubmitting: boolean;
  onSubmit: (data: AiTokenFormData) => void;
  onClose: () => void;
}

/** Hộp tạo/sửa token: tên, mô tả, scope (có lời giải thích từng quyền), hạn dùng. Scope chỉ thu hẹp quyền của tài khoản. */
export const AiTokenFormModal: React.FC<Props> = ({ isOpen, editing, isSubmitting, onSubmit, onClose }) => {
  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm<AiTokenFormData>({ resolver: zodResolver(schema), defaultValues: CREATE_DEFAULTS });

  // Nạp lại giá trị mỗi lần mở hộp (tạo mới thì trống, sửa thì lấy từ token) — đây là đồng bộ form, không phải tải dữ liệu.
  useEffect(() => {
    if (!isOpen) return;
    reset(
      editing
        ? { name: editing.name, description: editing.description, scopes: editing.scopes, expiresOn: isoToDateInput(editing.expiresAt) }
        : CREATE_DEFAULTS,
    );
  }, [isOpen, editing, reset]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} isBackdropClosable={false} className="max-w-lg p-6">
      <h2 className="mb-4 text-lg font-bold text-gray-800 dark:text-white">{editing ? `Sửa token: ${editing.name}` : 'Tạo token AI'}</h2>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <label htmlFor="ai-token-name" className={FORM_LABEL_CLASS}>Tên token</label>
          <input id="ai-token-name" {...register('name')} className={MODAL_INPUT_CLASS} placeholder="Dify chăm sóc" />
          {errors.name && <p className="mt-1 text-xs text-error-500">{errors.name.message}</p>}
        </div>
        <div>
          <label htmlFor="ai-token-description" className={FORM_LABEL_CLASS}>Mô tả (không bắt buộc)</label>
          <input id="ai-token-description" {...register('description')} className={MODAL_INPUT_CLASS} />
          {errors.description && <p className="mt-1 text-xs text-error-500">{errors.description.message}</p>}
        </div>
        <Controller
          control={control}
          name="scopes"
          render={({ field }) => (
            <fieldset>
              <legend className={FORM_LABEL_CLASS}>Quyền của token (scope)</legend>
              <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
                Scope chỉ thu hẹp quyền, không nới thêm: token luôn chạy với đúng quyền của tài khoản, giao với scope đã chọn.
              </p>
              <ul className="space-y-2">
                {AGENT_SCOPES.map((scope: AgentScope) => {
                  const checked = field.value.includes(scope);
                  const info = SCOPE_INFO[scope];
                  return (
                    <li key={scope}>
                      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                        <input
                          type="checkbox"
                          className={`${CHECKBOX_CLASS} mt-0.5`}
                          checked={checked}
                          onChange={() => field.onChange(checked ? field.value.filter((item) => item !== scope) : [...field.value, scope])}
                        />
                        <span>
                          <span className="block text-sm font-medium text-gray-800 dark:text-white">{info.label}</span>
                          <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{info.description}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {errors.scopes && <p className="mt-1 text-xs text-error-500">{errors.scopes.message}</p>}
            </fieldset>
          )}
        />
        <div>
          <label htmlFor="ai-token-expires" className={FORM_LABEL_CLASS}>Hết hạn vào cuối ngày (không bắt buộc)</label>
          <input id="ai-token-expires" type="date" {...register('expiresOn')} className={MODAL_INPUT_CLASS} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {isSubmitting ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : 'Tạo và nhận token'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
