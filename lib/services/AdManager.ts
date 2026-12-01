'use client';
/**
 * 📁 lib/services/AdManager.ts — ZAWAJ AI v2 (يستبدل الملف القديم)
 * ✅ أسماء الأحداث من enum الحزمة نفسها (لا نصوص مكتوبة يدوياً)
 * ✅ isReady يُضبط بعد نجاح prepareInterstitial حتى لو لم يصل حدث Loaded
 * ✅ إعادة تحميل تلقائية عند الفشل
 * ✅ لا يتعارض مع إعلان المكافأة (adState)
 * ✅ watchdog: لا يمكن أن يعلق الانتقال إذا لم يصل حدث الإغلاق
 */
import {
  IS_NATIVE, loadAdMob, initAdMob, adState,
  INTERSTITIAL_ID, INTERSTITIAL_IS_TEST,
} from './admobCore';

// ── إعدادات التردد ───────────────────────────────────────────
const MIN_INTERVAL_MS = 30_000; // أقل فاصل بين إعلانين Interstitial
const MAX_PER_SESSION = 30;

let listenersP: Promise<void> | null = null;
let isPreparing = false;
let isReady     = false;
let isShowing   = false;
let lastShownAt = 0;
let sessionCount = 0;
let pendingCallback: (() => void) | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

// إعادة المحاولة بتباعد متزايد (30ث ← 60ث ← … ← 5د) كي لا نُغرق AdMob بطلبات
// عند غياب الإعلانات (No fill). يُعاد الضبط عند أول نجاح.
const RETRY_MIN_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;
let retryDelay = RETRY_MIN_MS;

function scheduleRetry() {
  if (retryTimer) return;
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  retryTimer = setTimeout(() => { retryTimer = null; preloadInterstitial(); }, delay);
}

function finish() {
  isShowing = false;
  adState.fullscreenShowing = false;
  isReady = false;
  preloadInterstitial(); // جهّز الإعلان التالي
  const cb = pendingCallback;
  pendingCallback = null;
  cb?.();
}

function setupListeners(): Promise<void> {
  if (!listenersP) {
    listenersP = (async () => {
      await initAdMob();
      const mod = await loadAdMob();
      const { AdMob } = mod;
      const E: any = (mod as any).InterstitialAdPluginEvents ?? {};

      await AdMob.addListener(E.Loaded         ?? 'interstitialAdLoaded',
        () => { isReady = true; isPreparing = false; retryDelay = RETRY_MIN_MS; });
      await AdMob.addListener(E.FailedToLoad   ?? 'interstitialAdFailedToLoad',
        (e: any) => {
          console.error('[AdManager] load failed:', e);
          isReady = false; isPreparing = false; scheduleRetry();
        });
      await AdMob.addListener(E.Dismissed      ?? 'interstitialAdDismissed', finish);
      await AdMob.addListener(E.FailedToShow   ?? 'interstitialAdFailedToShow',
        (e: any) => { console.error('[AdManager] show failed:', e); finish(); });
    })().catch((e) => { listenersP = null; throw e; });
  }
  return listenersP;
}

/** حمّل إعلاناً مسبقاً (تُستدعى عند فتح الهوم وبعد كل عرض تلقائياً) */
export async function preloadInterstitial() {
  if (!IS_NATIVE || isPreparing || isReady) return;
  isPreparing = true;
  try {
    await setupListeners();
    const { AdMob } = await loadAdMob();
    await AdMob.prepareInterstitial({
      adId:      INTERSTITIAL_ID,
      isTesting: INTERSTITIAL_IS_TEST,
    });
    // prepareInterstitial تنتهي بعد اكتمال التحميل
    isReady = true;
    isPreparing = false;
    retryDelay = RETRY_MIN_MS;
    console.log('[AdManager] interstitial ready');
  } catch (e) {
    isReady = false;
    isPreparing = false;
    console.error(`[AdManager] preload error code=${(e as any)?.code} message=${(e as any)?.message}`, e);
    scheduleRetry();
  }
}

function canShow(): boolean {
  if (!IS_NATIVE) return false;
  if (isShowing || adState.fullscreenShowing || !isReady) return false;
  if (sessionCount >= MAX_PER_SESSION) return false;
  if (Date.now() - lastShownAt < MIN_INTERVAL_MS) return false;
  return true;
}

async function doShow(): Promise<void> {
  const { AdMob } = await loadAdMob();
  isShowing = true;
  adState.fullscreenShowing = true;
  lastShownAt = Date.now();
  sessionCount++;
  await AdMob.showInterstitial();
}

/** يعرض الإعلان إن كان جاهزاً ومسموحاً. يرجع true إذا عُرض فعلاً. */
export async function showInterstitialIfReady(): Promise<boolean> {
  if (!canShow()) {
    if (IS_NATIVE && !isReady) preloadInterstitial();
    return false;
  }
  try {
    await doShow();
    return true;
  } catch (e) {
    console.error('[AdManager] show error:', e);
    isShowing = false;
    adState.fullscreenShowing = false;
    isReady = false;
    preloadInterstitial();
    return false;
  }
}

/**
 * يعرض الإعلان (إن كان مؤهلاً) ثم ينفّذ onComplete بعد إغلاقه.
 * إن لم يكن جاهزاً ينفّذ onComplete فوراً بلا تأخير.
 */
export function showInterstitialThenRun(onComplete: () => void) {
  if (!canShow()) {
    if (IS_NATIVE && !isReady) preloadInterstitial();
    onComplete();
    return;
  }

  let done = false;
  let wd: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    if (done) return;
    done = true;
    if (wd) clearTimeout(wd);
    onComplete();
  };
  wd = setTimeout(run, 120_000); // شبكة أمان
  pendingCallback = run;

  doShow().catch((e) => {
    console.error('[AdManager] showThenRun error:', e);
    isShowing = false;
    adState.fullscreenShowing = false;
    isReady = false;
    pendingCallback = null;
    preloadInterstitial();
    run();
  });
}
