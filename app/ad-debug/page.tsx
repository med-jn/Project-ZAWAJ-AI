'use client';
/**
 * 📁 app/ad-debug/page.tsx — ZAWAJ AI (صفحة تشخيص مؤقتة — احذفها بعد حل المشكلة)
 *
 * تُحمِّل الإعلانات فقط (prepare) ولا تعرضها أبداً:
 *   ✅ لا نقرات ولا مشاهدات → لا مخاطرة على حساب AdMob
 *   ✅ لا مكافآت ولا تغيير في الرصيد
 * تختبر 4 حالات وتعرض رمز الخطأ والرسالة الحقيقيين من AdMob، ثم تستنتج السبب.
 * الفتح: في صفحة النقاط اضغط على «رصيدك الحالي» 7 مرات متتالية بسرعة.
 */
import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import {
  IS_NATIVE, loadAdMob, initAdMob,
  REWARDED_ID, REWARDED_IS_TEST, INTERSTITIAL_ID, INTERSTITIAL_IS_TEST,
} from '@/lib/services/admobCore';
import { verdict, buildReport, type TestResult } from '@/lib/services/adDiagnostics';

const GOOGLE_TEST_REWARDED     = 'ca-app-pub-3940256099942544/5224354917';
const GOOGLE_TEST_INTERSTITIAL = 'ca-app-pub-3940256099942544/1033173712';
const TIMEOUT_MS = 25_000;

const INITIAL: TestResult[] = [
  { id: 'rew-test', kind: 'rewarded',     label: 'مكافأة — وحدة Google التجريبية',     unit: GOOGLE_TEST_REWARDED },
  { id: 'rew-real', kind: 'rewarded',     label: 'مكافأة — وحدتك الحقيقية (المضمَّنة في البناء)', unit: REWARDED_ID },
  { id: 'int-test', kind: 'interstitial', label: 'Interstitial — وحدة Google التجريبية', unit: GOOGLE_TEST_INTERSTITIAL },
  { id: 'int-real', kind: 'interstitial', label: 'Interstitial — وحدتك (المضمَّنة في البناء)', unit: INTERSTITIAL_ID },
];

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(() => rej({ code: 'TIMEOUT', message: `لا رد بعد ${ms / 1000} ثانية` }), ms)),
  ]);
}

export default function AdDebugPage() {
  const router = useRouter();
  const [results, setResults] = useState<TestResult[]>(INITIAL);
  const [running, setRunning] = useState(false);
  const [copied,  setCopied]  = useState(false);

  const info: Record<string, string> = {
    'الوقت':            new Date().toISOString(),
    'المنصة':           Capacitor.getPlatform(),
    'متصل بالإنترنت':   typeof navigator !== 'undefined' ? String(navigator.onLine) : '?',
    'معرّف المكافأة مضمَّن؟':    REWARDED_IS_TEST     ? 'لا — يستخدم معرّف Google التجريبي (ENV مفقود)' : 'نعم (حقيقي)',
    'معرّف Interstitial مضمَّن؟': INTERSTITIAL_IS_TEST ? 'لا — يستخدم معرّف Google التجريبي (ENV مفقود)' : 'نعم (حقيقي)',
    'الجهاز (UA)':      typeof navigator !== 'undefined' ? navigator.userAgent : '?',
  };

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setCopied(false);
    setResults(INITIAL.map(r => ({ ...r, ok: undefined })));

    try { await initAdMob(); } catch (e: any) {
      setResults(INITIAL.map(r => ({ ...r, ok: false, ms: 0, code: 'INIT', message: `فشل initialize: ${e?.message ?? e}` })));
      setRunning(false);
      return;
    }
    const { AdMob } = await loadAdMob();

    for (const t of INITIAL) {
      const started = Date.now();
      let patch: Partial<TestResult>;
      try {
        // isTesting=false دائماً: نريد رؤية ما يفعله AdMob فعلاً بلا أي تحايل
        const opts = { adId: t.unit, isTesting: false };
        await withTimeout(
          t.kind === 'rewarded' ? AdMob.prepareRewardVideoAd(opts) : AdMob.prepareInterstitial(opts),
          TIMEOUT_MS,
        );
        patch = { ok: true, ms: Date.now() - started };
      } catch (e: any) {
        patch = {
          ok: false,
          ms: Date.now() - started,
          code: String(e?.code ?? e?.errorCode ?? '?'),
          message: String(e?.message ?? e?.errorMessage ?? (typeof e === 'string' ? e : JSON.stringify(e))),
        };
      }
      setResults(prev => prev.map(r => (r.id === t.id ? { ...r, ...patch } : r)));
    }
    setRunning(false);
  }, [running]);

  const v      = verdict(results);
  const report = buildReport(info, results);
  const color  = { idle: '#94a3b8', ok: '#22c55e', warn: '#f59e0b', bad: '#ef4444' }[v.level];

  const copy = async () => {
    try { await navigator.clipboard.writeText(report); setCopied(true); } catch { /* الصق من الشاشة بدلاً */ }
  };

  const card: React.CSSProperties = {
    background: 'var(--bg-elevated, #1a1a24)', border: '1px solid var(--glass-border, #333)',
    borderRadius: 14, padding: 14, marginBottom: 12,
  };

  return (
    <div dir="rtl" style={{ padding: '16px 16px 96px', color: 'var(--text-main, #fff)', minHeight: '100dvh' }}>
      <button onClick={() => router.back()} style={{ background: 'none', border: 'none', color: 'var(--text-tertiary, #aaa)', marginBottom: 8 }}>
        ← رجوع
      </button>
      <h1 style={{ fontSize: 18, fontWeight: 900, margin: '0 0 4px' }}>تشخيص الإعلانات</h1>
      <p style={{ fontSize: 12, color: 'var(--text-tertiary, #aaa)', margin: '0 0 14px', lineHeight: 1.7 }}>
        تحميل فقط — لا يعرض أي إعلان ولا يمنح مكافأة. شغّله على الهاتف العادي (غير المسجَّل كجهاز اختبار).
      </p>

      {!IS_NATIVE && (
        <div style={{ ...card, borderColor: '#f59e0b' }}>هذه الصفحة تعمل داخل التطبيق فقط (ليس في المتصفح).</div>
      )}

      <button
        onClick={run} disabled={running || !IS_NATIVE}
        style={{
          width: '100%', padding: '14px', borderRadius: 14, border: 'none', fontWeight: 900, fontSize: 15,
          background: running ? '#475569' : 'linear-gradient(135deg,#16a34a,#22c55e)', color: '#fff', marginBottom: 14,
        }}
      >
        {running ? 'جارٍ الاختبار…' : 'شغّل الاختبار'}
      </button>

      {results.map(r => (
        <div key={r.id} style={card}>
          <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 4 }}>{r.label}</div>
          <div dir="ltr" style={{ fontSize: 11, color: 'var(--text-tertiary, #aaa)', wordBreak: 'break-all', marginBottom: 6 }}>{r.unit}</div>
          <div style={{ fontSize: 13, fontWeight: 800, color: r.ok === undefined ? '#94a3b8' : r.ok ? '#22c55e' : '#ef4444' }}>
            {r.ok === undefined ? (running ? '…' : 'لم يُشغَّل') : r.ok ? `✓ نجح (${r.ms}ms)` : `✗ فشل — رمز ${r.code}`}
          </div>
          {r.ok === false && (
            <div dir="ltr" style={{ fontSize: 12, marginTop: 4, color: '#fca5a5', wordBreak: 'break-word' }}>{r.message}</div>
          )}
        </div>
      ))}

      <div style={{ ...card, borderColor: color }}>
        <div style={{ fontWeight: 900, color, marginBottom: v.details.length ? 8 : 0 }}>{v.title}</div>
        {v.details.map((d, i) => (
          <div key={i} style={{ fontSize: 12.5, lineHeight: 1.8, color: 'var(--text-secondary, #cbd5e1)' }}>• {d}</div>
        ))}
      </div>

      <div style={card}>
        <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>معلومات الجهاز والبناء</div>
        <pre dir="ltr" style={{ fontSize: 10.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: 0, color: 'var(--text-tertiary, #aaa)' }}>
          {Object.entries(info).map(([k, val]) => `${k}: ${val}`).join('\n')}
        </pre>
      </div>

      <button onClick={copy} style={{ width: '100%', padding: 12, borderRadius: 12, border: '1px solid var(--glass-border, #333)', background: 'transparent', color: 'inherit', fontWeight: 700 }}>
        {copied ? 'تم النسخ ✓' : 'نسخ التقرير كاملاً'}
      </button>
    </div>
  );
}
