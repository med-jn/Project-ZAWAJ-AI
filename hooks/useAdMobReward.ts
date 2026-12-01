'use client';
/**
 * 📁 hooks/useAdMobReward.ts — ZAWAJ AI v2 (يستبدل الملف القديم)
 * غلاف رقيق فوق RewardedAdService (كل المنطق صار في الخدمة).
 * نفس الاسم والواجهة السابقة، فلا يلزم تعديل صفحة النقاط.
 */
import { useCallback, useSyncExternalStore } from 'react';
import {
  showRewardedAd, subscribeAdStatus, getAdStatus,
} from '@/lib/services/RewardedAdService';

export function useSmartAdMobReward(_userId?: string, _rewardAmount = 3) {
  const status = useSyncExternalStore(
    subscribeAdStatus,
    getAdStatus,
    () => 'idle' as const,
  );

  const showAd = useCallback(() => { showRewardedAd(false); }, []);

  return {
    showAd,
    isLoadingAd: status === 'loading',
    showing:     status === 'showing',
    isAdReady:   false, // للتوافق مع أي كود قديم
    readyCount:  0,
  };
}
