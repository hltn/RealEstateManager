import { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../ui/modal';
import { MODAL_INPUT_CLASS } from '@crm/lib/uiClasses';
import type { IssuedToken } from '../../hooks/useAgentCredentials';

interface Props {
  issued: IssuedToken | null;
  onClose: () => void;
}

/**
 * Hộp hiện token một lần. Chỉ đóng được sau khi đã sao chép hoặc bấm "Tôi đã lưu token":
 * Esc/nhấp nền không được làm mất token duy nhất chưa ai lưu. Đóng là xóa token khỏi state của màn.
 */
export const IssuedTokenDialog: React.FC<Props> = ({ issued, onClose }) => {
  const [isCopied, setIsCopied] = useState(false);

  const close = () => {
    setIsCopied(false);
    onClose();
  };

  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setIsCopied(true);
    } catch {
      toast.error('Không sao chép được. Hãy chọn token trong ô và sao chép thủ công.');
    }
  };

  return (
    <Modal
      isOpen={issued !== null}
      onClose={() => {
        if (isCopied) close();
      }}
      showCloseButton={false}
      isBackdropClosable={false}
      className="max-w-lg p-6"
    >
      <div role="alertdialog" aria-modal="true" aria-labelledby="ai-token-issued-title" className="space-y-4">
        <h2 id="ai-token-issued-title" className="text-lg font-bold text-gray-800 dark:text-white">
          {issued?.kind === 'rotate' ? 'Token mới' : 'Token vừa tạo'}: {issued?.credentialName}
        </h2>
        <p role="alert" className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-500">
          Token chỉ hiện đúng một lần. Sau khi đóng hộp này không ai xem lại được, chỉ có thể xoay vòng để lấy token mới. Hãy sao chép và lưu vào nơi an toàn ngay.
        </p>
        <input
          readOnly
          aria-label="Token"
          value={issued?.token ?? ''}
          onFocus={(event) => event.currentTarget.select()}
          className={`${MODAL_INPUT_CLASS} font-mono`}
        />
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => void copy()}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
          >
            {isCopied ? 'Đã sao chép' : 'Sao chép token'}
          </button>
          <button type="button" onClick={close} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600">
            Tôi đã lưu token
          </button>
        </div>
      </div>
    </Modal>
  );
};
