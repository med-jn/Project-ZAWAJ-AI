'use client';
/**
 * 📁 lib/services/admobCore.ts — ZAWAJ AI (ملف جديد)
 * ✅ تهيئة AdMob مرة واحدة فقط (مشتركة بين Interstitial و Rewarded)
 * ✅ معرّفات الوحدات الإعلانية + علم "اختبار" لكل نوع
 * ✅ adState: يمنع ظهور إعلانين في وقت واحد
 */
import { Capacitor } from '@capacitor/core';

export const IS_NATIVE = Capacitor.isNativePlatform();

const TEST_REWARDED     = 'ca-app-pub-3940256099942544/5224354917';
const TEST_INTERSTITIAL = 'ca-app-pub-3940256099942544/1033173712';

// ⚠️ يجب كتابة process.env.NEXT_PUBLIC_* حرفياً ليدمجها Next وقت البناء
export const REWARDED_ID         = process.env.NEXT_PUBLIC_ADMOB_REWARDED_ID     || TEST_REWARDED;
export const REWARDED_IS_TEST    = !process.env.NEXT_PUBLIC_ADMOB_REWARDED_ID;
export const INTERSTITIAL_ID     = process.env.NEXT_PUBLIC_ADMOB_INTERSTITIAL_ID || TEST_INTERSTITIAL;
export const INTERSTITIAL_IS_TEST = !process.env.NEXT_PUBLIC_ADMOB_INTERSTITIAL_ID;

if (IS_NATIVE) {
  console.log('[AdMob] units', {
    rewarded:     REWARDED_IS_TEST     ? 'TEST ID (ENV مفقود)' : REWARDED_ID,
    interstitial: INTERSTITIAL_IS_TEST ? 'TEST ID (ENV مفقود)' : INTERSTITIAL_ID,
  });
}

/** يُضبط true أثناء عرض أي إعلان بملء الشاشة */
export const adState = { fullscreenShowing: false };

type AdMobModule = typeof import('@capacitor-community/admob');

let modPromise:  Promise<AdMobModule> | null = null;
let initPromise: Promise<void> | null = null;

export function loadAdMob(): Promise<AdMobModule> {
  if (!modPromise) modPromise = import('@capacitor-community/admob');
  return modPromise;
}

export function initAdMob(): Promise<void> {
  if (!IS_NATIVE) return Promise.resolve();
  if (!initPromise) {
    initPromise = (async () => {
      const { AdMob } = await loadAdMob();
      await AdMob.initialize({
        requestTrackingAuthorization: false,
        initializeForTesting: REWARDED_IS_TEST || INTERSTITIAL_IS_TEST,
      });
    })().catch((e) => {
      initPromise = null; // اسمح بإعادة المحاولة
      throw e;
    });
  }
  return initPromise;
}
