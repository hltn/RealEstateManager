import PageMeta from '../components/common/PageMeta';
import { AiTokenManager } from '../components/aiTokens/AiTokenManager';

/** Chú thích nguyên tắc quyền: dùng chung cho màn của chính mình và màn Admin xem hộ. */
export const TokenPermissionNote: React.FC = () => (
  <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
    <p className="font-medium">Token chạy với đúng quyền của tài khoản này, giao ∩ scope.</p>
    <p className="mt-1 text-xs">
      Agent cầm token chỉ làm được việc mà tài khoản này làm được, và chỉ trong các nhóm quyền (scope) bạn chọn cho token. Scope chỉ thu hẹp, không bao giờ nới thêm. Mỗi tài khoản có tối đa 10 token.
    </p>
  </div>
);

/** `/account/ai-tokens` — token AI của chính tài khoản đang đăng nhập (mọi vai trò CRM). */
const AiTokensScreen: React.FC = () => (
  <div className="space-y-6">
    <PageMeta title="Token AI" description="Token AI của tài khoản" />
    <div>
      <h1 className="text-xl font-bold text-gray-800 dark:text-white">Token AI</h1>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Cấp token cho agent AI của bạn (Dify, Claude Code…) truy cập CRM qua MCP. Token là của riêng tài khoản bạn.
      </p>
    </div>
    <TokenPermissionNote />
    <AiTokenManager owner={{ kind: 'me' }} />
  </div>
);

export default AiTokensScreen;
