/**
 * 📁 lib/services/outOfCoins.ts — ZAWAJ AI (ملف جديد)
 * نقطة واحدة تُستدعى كلما عجز الرصيد عن تنفيذ إجراء.
 * OutOfCoinsSheet (في ClientLayout) يستمع لهذا الحدث ويعرض عرض الإعلان.
 */
export const OUT_OF_COINS_EVENT = 'zawaj:out-of-coins';

export function notifyOutOfCoins(action?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OUT_OF_COINS_EVENT, { detail: { action } }));
}
