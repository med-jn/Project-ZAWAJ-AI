'use client';
/**
 * 📁 lib/services/RewardedAdService.ts — ZAWAJ AI v3 (SSV)
 *
 * ✅ لا يُمنح أي شيء من التطبيق. التطبيق فقط يعرض الإعلان ويمرّر هوية
 *    المستخدم لـ AdMob (ssv). بعد المشاهدة يستدعي AdMob الخادم
 *    (Edge Function: admob-ssv) الذي يتحقق من توقيع Google ويمنح الرصيد.
 * ✅ هنا ننتظر تأكيد الخادم (نقرأ ad_reward_events) ونعرض النتيجة للمستخدم.
 * ✅ مستمعون مسجّلون مرة واحدة للتطبيق كله (لا مكافآت مزدوجة).
 */
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import {
  IS_NATIVE, loadAdMob, initAdMob, adState,
  REWARDED_ID, REWARDED_IS_TEST,
} from './admobCore';

type Status = 'idle' | 'loading' | 'showing';

let status: Status = 'idle';
const subs = new Set<() => void>();
function setStatus(s: Status) { status = s; subs.forEach(f => f()); }
export function subscribeAdStatus(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; }
export function getAdStatus(): Status { return status; }

// حالة الدورة الحالية
let currentUserId    = '';
let currentIsBonus   = false;
let currentBaseline: string | null = null; // آخر حدث مكافأة قبل بدء المشاهدة (ساعة قاعدة البيانات)
let rewardedThisShow = false;
let bonusOffered     = false;
let listenersP: Promise<void> | null = null;
let lastLoadError: unknown = null; // آخر خطأ تحميل وصل من حدث AdMob (يحمل الكود)

/** يستخرج الكود والرسالة من أي شكل خطأ (حدث الإضافة أو rejection) */
function adErrorInfo(e: any) {
  let raw = '';
  try { raw = JSON.stringify(e, ['code', 'message', 'errorCode', 'errorMessage', 'name', 'data']) ?? ''; } catch {}
  const code    = e?.code ?? e?.errorCode ?? e?.data?.code ?? null;
  const message = String(e?.message ?? e?.errorMessage ?? (typeof e === 'string' ? e : ''));
  return { code, message, raw };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ── انتظار تأكيد الخادم ──────────────────────────────────────
interface RewardEvent { status: string; amount: number; is_bonus: boolean }

async function fetchBaseline(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('ad_reward_events')
    .select('created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.created_at ?? null;
}

async function waitForVerifiedReward(userId: string, baseline: string | null): Promise<RewardEvent | null> {
  for (let i = 0; i < 15; i++) {            // حتى ~30 ثانية
    await sleep(i === 0 ? 1500 : 2000);
    let q = supabase
      .from('ad_reward_events')
      .select('status,amount,is_bonus,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1);
    if (baseline) q = q.gt('created_at', baseline);
    const { data, error } = await q.maybeSingle();
    if (error) console.error('[Reward] poll error:', error);
    if (data) return data as RewardEvent;
  }
  return null;
}

async function verifyAndNotify(userId: string, baseline: string | null, wasBonus: boolean) {
  const id = toast.loading('جارٍ تأكيد المكافأة…');
  const ev = await waitForVerifiedReward(userId, baseline);

  if (!ev) {
    console.warn('[Reward] no SSV confirmation within timeout');
    toast('استُلمت المكافأة وستظهر في رصيدك خلال لحظات.', { id });
    return;
  }
  if (ev.status === 'granted') {
    toast.success(`تمت إضافة ${ev.amount} نقطة!`, { id });
    window.dispatchEvent(new CustomEvent('zawaj:coins-granted'));
    if (!wasBonus && !bonusOffered) {
      bonusOffered = true;
      setTimeout(() => offerBonus(ev.amount), 600);
    }
  } else if (ev.status === 'rejected_cap') {
    toast.error('بلغت الحد اليومي لمكافآت الإعلانات.', { id });
  } else {
    toast.error('تعذّر منح المكافأة الإضافية.', { id });
  }
}

function offerBonus(amount: number) {
  toast('شاهد إعلاناً إضافياً واكسب الضعف؟', {
    description: `+${amount} نقطة إضافية`,
    action: { label: 'مشاهدة', onClick: () => { showRewardedAd(true); } },
    duration: 6000,
  });
}

// ── المستمعون (مرة واحدة) ────────────────────────────────────
function setupListeners(): Promise<void> {
  if (!listenersP) {
    listenersP = (async () => {
      await initAdMob();
      const mod = await loadAdMob();
      const { AdMob } = mod;
      const R: any = (mod as any).RewardAdPluginEvents ?? {};

      await AdMob.addListener(R.Rewarded ?? 'onRewardedVideoAdReward', () => {
        if (rewardedThisShow) return;
        rewardedThisShow = true;
        console.log('[Reward] reward earned — waiting for server verification');
        verifyAndNotify(currentUserId, currentBaseline, currentIsBonus);
      });

      await AdMob.addListener(R.Dismissed ?? 'onRewardedVideoAdDismissed', () => {
        adState.fullscreenShowing = false;
        setStatus('idle');
        if (!rewardedThisShow) console.warn('[Reward] dismissed without reward');
        rewardedThisShow = false;
      });

      await AdMob.addListener(R.FailedToLoad ?? 'onRewardedVideoAdFailedToLoad', (e: any) => {
        lastLoadError = e;
        console.error('[Reward] failed to load (event):', JSON.stringify(e));
      });

      await AdMob.addListener(R.FailedToShow ?? 'onRewardedVideoAdFailedToShow', (e: any) => {
        console.error('[Reward] failed to show:', e);
        adState.fullscreenShowing = false;
        rewardedThisShow = false;
        setStatus('idle');
        // لا toast هنا: وعد showRewardVideoAd يُرفض أيضاً ويعالجه catch في showRewardedAd
        // (وإلا يظهر التنبيه مرتين)
      });
    })().catch((e) => { listenersP = null; throw e; });
  }
  return listenersP;
}

/** نقرة واحدة = تحميل + عرض فوري. isBonus=true للإعلان الإضافي. */
export async function showRewardedAd(isBonus = false) {
  if (status !== 'idle') return;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) { toast.error('يجب تسجيل الدخول أولاً.'); return; }

  if (!IS_NATIVE) {
    toast('إعلانات المكافأة تعمل داخل التطبيق فقط.');
    return;
  }

  currentUserId    = user.id;
  currentIsBonus   = isBonus;
  rewardedThisShow = false;
  if (!isBonus) bonusOffered = false;

  setStatus('loading');
  lastLoadError = null;
  let step = 'init';
  try {
    await setupListeners();
    step = 'baseline';
    // فشل هذه القراءة لا يجب أن يمنع عرض الإعلان
    currentBaseline = await fetchBaseline(user.id).catch(() => null);

    step = 'prepare';
    const { AdMob } = await loadAdMob();
    await AdMob.prepareRewardVideoAd({
      adId:      REWARDED_ID,
      isTesting: REWARDED_IS_TEST,
      // يصل لخادمك مُوقَّعاً من Google: user_id و custom_data
      ssv: { userId: user.id, customData: isBonus ? 'bonus' : 'normal' },
    });

    step = 'show';
    adState.fullscreenShowing = true;
    setStatus('showing');
    await AdMob.showRewardVideoAd();
  } catch (e) {
    // في الإصدار 8.x: showRewardVideoAd() تُرفض برمز REWARDED_AD_CANCELLED إذا أغلق
    // المستخدم الإعلان قبل نيل المكافأة. هذا ليس فشل تحميل ولا يستحق رسالة خطأ.
    if (String(adErrorInfo(e).code ?? '') === 'REWARDED_AD_CANCELLED') {
      adState.fullscreenShowing = false;
      setStatus('idle');
      toast('أُغلق الإعلان قبل انتهائه، فلم تُمنح المكافأة.');
      return;
    }

    // حدث FailedToLoad يحمل الكود الحقيقي غالباً، فنفضّله على الـ rejection
    const info = adErrorInfo(lastLoadError ?? e);
    console.error(`[Reward] ad flow failed at step="${step}"`, JSON.stringify(info), 'rejection:', JSON.stringify(adErrorInfo(e)));
    adState.fullscreenShowing = false;
    setStatus('idle');

    const code = String(info.code ?? '');
    const text =
      /no ad config/i.test(info.message) ? 'AdMob لا يتعرف على معرّف وحدة الإعلان.' :
      code === '3' || /no fill/i.test(info.message) ? 'لا يتوفر إعلان مناسب حالياً، حاول بعد قليل.' :
      code === '2' || /network/i.test(info.message) ? 'تحقق من اتصالك بالإنترنت ثم حاول مجدداً.' :
      'تعذر تحميل الإعلان حالياً، حاول مجدداً بعد قليل.';
    // الرسالة الحقيقية من AdMob + آخر 8 خانات من المعرّف المضمَّن في البناء (للتشخيص)
    toast.error(text, {
      description: `${step} / ${code || '?'} — ${(info.message || '').slice(0, 70)} — …${REWARDED_ID.slice(-8)}${REWARDED_IS_TEST ? ' (TEST)' : ''}`,
      duration: 12000,
    });
  }
}
