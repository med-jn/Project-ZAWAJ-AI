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

      await AdMob.addListener(R.FailedToShow ?? 'onRewardedVideoAdFailedToShow', (e: any) => {
        console.error('[Reward] failed to show:', e);
        adState.fullscreenShowing = false;
        rewardedThisShow = false;
        setStatus('idle');
        toast.error('تعذر عرض الإعلان، حاول مجدداً.');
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
  try {
    await setupListeners();
    currentBaseline = await fetchBaseline(user.id);

    const { AdMob } = await loadAdMob();
    await AdMob.prepareRewardVideoAd({
      adId:      REWARDED_ID,
      isTesting: REWARDED_IS_TEST,
      // يصل لخادمك مُوقَّعاً من Google: user_id و custom_data
      ssv: { userId: user.id, customData: isBonus ? 'bonus' : 'normal' },
    });

    adState.fullscreenShowing = true;
    setStatus('showing');
    await AdMob.showRewardVideoAd();
  } catch (e) {
    console.error('[Reward] ad flow failed:', e);
    adState.fullscreenShowing = false;
    setStatus('idle');
    toast.error('تعذر تحميل الإعلان حالياً، حاول مجدداً بعد قليل.');
  }
}
