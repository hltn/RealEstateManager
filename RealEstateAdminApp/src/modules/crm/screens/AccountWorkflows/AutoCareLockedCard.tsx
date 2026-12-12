import { CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { isAutoCareAvailable } from '@crm/workflows/types';

/**
 * Công tắc "agent tự chăm mọi khách đang watch của tôi": KHÓA tới khi có kênh Zalo thật (`isAutoCareAvailable()`).
 * Không gọi API: bật được sẽ nghĩa là agent nhắn tin cho khách thật, nên cảnh báo rõ trước khi mở khóa ở bản sau.
 */
export const AutoCareLockedCard = () => {
  const isLocked = !isAutoCareAvailable();
  return (
    <section className={`${CARD_CLASS} p-4 sm:p-5`} aria-labelledby="wf-autocare-title" data-testid="wf-autocare">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="wf-autocare-title" className={CARD_TITLE_CLASS}>
            Cho phép agent tự chăm mọi khách đang watch của tôi
            {isLocked && <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.gray} ml-2 align-middle`}>Chờ kết nối Zalo</span>}
          </h2>
          <p className={`${MUTED_TEXT_CLASS} mt-1`}>
            Khi bật, agent sẽ TỰ NHẮN TIN cho khách theo workflow, không qua bạn duyệt từng tin. Hiện chưa có kênh gửi thật nên tính năng đang khóa: agent chỉ nhắc bạn, người gửi vẫn là bạn.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked="false"
          aria-labelledby="wf-autocare-title"
          disabled={isLocked}
          title={isLocked ? 'Chờ kết nối Zalo' : undefined}
          className="relative mt-1 inline-flex h-6 w-11 shrink-0 cursor-not-allowed items-center rounded-full bg-gray-200 opacity-60 dark:bg-gray-700"
        >
          <span className="inline-block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow" />
        </button>
      </div>
    </section>
  );
};
