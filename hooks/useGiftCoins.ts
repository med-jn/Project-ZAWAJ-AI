'use client';
/**
 * 📁 hooks/useGiftCoins.ts — ZAWAJ AI v2 (يستبدل الملف القديم)
 *
 * ✅ نفس الواجهة السابقة
 * ✅ أخطاء قراءة الرصيد تُسجَّل في console (كانت تُبتلع بصمت — سبب ظهور 0)
 * ✅ عند عدم كفاية الرصيد: notifyOutOfCoins() بدل toast فقط
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase/client';
import { notifyOutOfCoins } from '@/lib/services/outOfCoins';

const COSTS: Record<string, number> = {
  like:    5,
  pass:    1,
  view:    1,
  message: 10,
};

export interface DeductParams {
  action:     'like' | 'pass' | 'view' | 'message';
  target_id?: string;
  notes?:     string;
}

export function useGiftCoins() {
  const [balance, setBalance] = useState<number | null>(null);
  const balanceRef = useRef<number | null>(null);

  useEffect(() => { balanceRef.current = balance; }, [balance]);

  // ── جلب الرصيد الأولي + مراقبة realtime ──────────────────
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let mounted = true;

    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !mounted) return;

      const { data, error } = await supabase
        .from('wallets')
        .select('balance_free')
        .eq('id', user.id)
        .single();

      if (error) {
        // غالباً: RLS يمنع SELECT على wallets، أو لا يوجد صف
        console.error('[useGiftCoins] wallet read failed:', error);
      }
      if (mounted && data) setBalance(data.balance_free ?? 0);

      channel = supabase
        .channel(`wallet_${user.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'wallets', filter: `id=eq.${user.id}` },
          (payload) => {
            const newBal = (payload.new as any)?.balance_free ?? 0;
            if (mounted) setBalance(newBal);
          }
        )
        .subscribe();
    })();

    return () => {
      mounted = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  // ── تحقق محلي فوري ────────────────────────────────────────
  const canAfford = useCallback((action: DeductParams['action']): boolean => {
    const cost = COSTS[action] ?? 0;
    const bal  = balanceRef.current;
    if (bal === null) return true; // لم يُحمَّل بعد → الخادم يقرر
    return bal >= cost;
  }, []);

  // ── خصم optimistic ────────────────────────────────────────
  const deduct = useCallback(async (params: DeductParams): Promise<boolean> => {
    const cost = COSTS[params.action] ?? 0;

    setBalance(prev => (prev !== null ? prev - cost : null));

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setBalance(prev => (prev !== null ? prev + cost : null));
        return false;
      }

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/deduct-gift-coins`,
        {
          method:  'POST',
          headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(params),
        }
      );

      const result = await res.json();

      if (!result.success) {
        if (result.error === 'insufficient_balance') {
          setBalance(result.balance_free ?? 0); // الرصيد الحقيقي من الخادم
          notifyOutOfCoins(params.action);
        } else {
          setBalance(prev => (prev !== null ? prev + cost : null));
        }
        return false;
      }

      setBalance(result.balance_free);
      // وصل الرصيد للصفر → اعرض فرصة الإعلان فوراً
      if (result.balance_free < Math.min(...Object.values(COSTS))) {
        notifyOutOfCoins(params.action);
      }
      return true;

    } catch (err) {
      setBalance(prev => (prev !== null ? prev + cost : null));
      console.error('[useGiftCoins]', err);
      return false;
    }
  }, []);

  const deductBackground = useCallback((params: DeductParams) => {
    deduct(params).catch(() => {});
  }, [deduct]);

  return { deduct, deductBackground, canAfford, balance };
}
