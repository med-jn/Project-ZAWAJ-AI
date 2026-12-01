'use client';
/**
 * 📁 components/wallet/OutOfCoinsSheet.tsx — ZAWAJ AI (ملف جديد)
 * يظهر فور نفاد الرصيد ويعرض زر مشاهدة إعلان المكافأة.
 * (إعلان المكافأة يجب أن يكون باختيار المستخدم حسب سياسة AdMob)
 * يُركَّب مرة واحدة في ClientLayout.
 */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { PlayCircle, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { OUT_OF_COINS_EVENT } from '@/lib/services/outOfCoins';
import { useSmartAdMobReward } from '@/hooks/useAdMobReward';

export default function OutOfCoinsSheet() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { showAd, isLoadingAd, showing } = useSmartAdMobReward();

  useEffect(() => {
    const onOut     = () => setOpen(true);
    const onGranted = () => setOpen(false);
    window.addEventListener(OUT_OF_COINS_EVENT, onOut);
    window.addEventListener('zawaj:coins-granted', onGranted);
    return () => {
      window.removeEventListener(OUT_OF_COINS_EVENT, onOut);
      window.removeEventListener('zawaj:coins-granted', onGranted);
    };
  }, []);

  const busy = isLoadingAd || showing;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={() => !busy && setOpen(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 9500,
            background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end',
          }}
        >
          <motion.div
            initial={{ y: 320 }} animate={{ y: 0 }} exit={{ y: 320 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            onClick={e => e.stopPropagation()}
            dir="rtl"
            style={{
              width: '100%', padding: '24px 20px calc(24px + env(safe-area-inset-bottom))',
              borderRadius: '24px 24px 0 0', background: 'var(--bg-elevated)',
              border: '1px solid var(--glass-border)', position: 'relative',
            }}
          >
            <button
              onClick={() => setOpen(false)} disabled={busy} aria-label="إغلاق"
              style={{ position: 'absolute', top: 14, left: 14, background: 'none', border: 'none', color: 'var(--text-tertiary)' }}
            >
              <X size={20} />
            </button>

            <p style={{ color: 'var(--text-main)', fontWeight: 900, fontSize: 'var(--text-lg)', margin: '0 0 6px' }}>
              انتهى رصيدك من العملات
            </p>
            <p style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)', margin: '0 0 18px', lineHeight: 1.6 }}>
              شاهد فيديو قصيراً واحصل على عملات لمتابعة التصفح والتفاعل.
            </p>

            <button
              onClick={showAd} disabled={busy}
              style={{
                width: '100%', padding: '14px 16px', borderRadius: 16,
                border: '1.5px solid rgba(34,197,94,0.45)',
                background: 'linear-gradient(135deg,#16a34a,#22c55e)',
                color: '#fff', fontWeight: 900, fontSize: 'var(--text-base)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                opacity: busy ? 0.7 : 1,
              }}
            >
              <PlayCircle size={20} />
              {busy ? 'جارٍ التحضير…' : 'شاهد إعلاناً واربح عملات'}
            </button>

            <button
              onClick={() => { setOpen(false); router.push('/points'); }} disabled={busy}
              style={{
                width: '100%', marginTop: 10, padding: '12px 16px', borderRadius: 16,
                background: 'transparent', border: '1px solid var(--glass-border)',
                color: 'var(--text-secondary)', fontWeight: 700, fontSize: 'var(--text-sm)',
              }}
            >
              صفحة الرصيد
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
