'use client';
/**
 * 📁 app/reports/page.tsx — ZAWAJ AI  (v3)
 * مركز البلاغات: بلاغاتي (آخر 10) + تنبيهات حسابي (آخر 10، بدرجات: تنبيه/تحذير/تقييد) + الطعن لمرة واحدة.
 * تنظيم: صفوف مضغوطة، عنصر واحد مفتوح في كل مرة، والخادم يعيد 10 صفوف فقط (لا تكديس بيانات).
 * خصوصية: لا تُعرض بلاغات الآخرين ضدك ولا هوية أي مُبلِّغ ولا ملاحظات المشرفين.
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check, ChevronLeft, Clock, Flag, MessageCircle, ShieldAlert, X } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import PageHeader from '@/components/layout/PageHeader';

const SUPPORT_EMAIL = 'support@orcaup.com';

type MyReport = {
  id: string;
  ref_no: number | null;
  reason: string | null;
  details: string | null;
  status: string | null;
  target_type: string | null;
  created_at: string;
  updated_at: string | null;
  attachments_count: number | null;
};

type Notice = {
  id: string;
  kind: 'notice' | 'warning' | 'hidden' | 'restored' | 'suspended' | 'reinstated';
  severity: 'notice' | 'warning' | 'restriction';
  title: string;
  message: string;
  created_at: string;
  withdrawn_at: string | null;
  appeal_status: 'pending' | 'accepted' | 'rejected' | null;
  appeal_response: string | null;
  appeal_created_at: string | null;
};

const REASON_LABELS: Record<string, string> = {
  child_safety: 'سلامة القاصرين',
  underage: 'عمر غير حقيقي',
  fake_identity: 'انتحال أو معلومات غير حقيقية',
  inappropriate_photos: 'صور غير مناسبة',
  harassment: 'إزعاج أو سلوك غير محترم',
  sexual_content: 'محتوى غير لائق',
  scam: 'احتيال أو طلبات مالية',
  spam: 'رسائل مزعجة أو متكررة',
  married_not_serious: 'غير جاد في الزواج',
  offensive_language: 'ألفاظ أو تصرفات مسيئة',
  other: 'سبب آخر',
};

// حالات البلاغ كما تُعرض لصاحبه (لا نكشف تفاصيل الإجراء ضد الطرف الآخر)
const STATUS: Record<string, { label: string; hint: string; color: string; icon: any; open: boolean }> = {
  pending:       { label: 'قيد الانتظار',    hint: 'استلمنا بلاغك وهو بانتظار المراجعة.',         color: '#eab308', icon: Clock,       open: true  },
  investigating: { label: 'قيد المراجعة',    hint: 'يراجع فريق الإشراف بلاغك الآن.',             color: '#38bdf8', icon: ShieldAlert, open: true  },
  resolved:      { label: 'اكتملت المعالجة', hint: 'اتخذنا الإجراء المناسب وفق سياسات التطبيق.', color: '#22c55e', icon: Check,       open: false },
  rejected:      { label: 'لم تتبيّن مخالفة', hint: 'لم نجد مخالفة لسياسات التطبيق. يمكنك تقديم بلاغ جديد بأدلة إضافية.', color: '#9ca3af', icon: X, open: false },
};

// الدرجات: تنبيه (أصفر) / تحذير (برتقالي) / تقييد (أحمر) — ورفع القيد (أخضر)
const SEVERITY_STYLE: Record<Notice['severity'], { color: string; label: string }> = {
  notice:      { color: '#eab308', label: 'تنبيه' },
  warning:     { color: '#fb923c', label: 'تحذير' },
  restriction: { color: '#ef4444', label: 'تقييد' },
};
function noticeStyle(n: Notice): { color: string; label: string } {
  if (n.kind === 'restored')   return { color: '#22c55e', label: 'إعادة الظهور' };
  if (n.kind === 'reinstated') return { color: '#22c55e', label: 'إعادة التفعيل' };
  return SEVERITY_STYLE[n.severity] ?? SEVERITY_STYLE.notice;
}
const APPEAL_STATUS: Record<string, { label: string; color: string }> = {
  pending:  { label: 'طعنك قيد المراجعة', color: '#eab308' },
  accepted: { label: 'تم قبول طعنك',      color: '#22c55e' },
  rejected: { label: 'رُفض الطعن',        color: '#9ca3af' },
};

const refLabel = (n: number | null, id: string) =>
  n ? `ZR-${String(n).padStart(6, '0')}` : `#${id.slice(0, 8).toUpperCase()}`;

const fmtDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString('ar', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
};

export default function ReportsCenterPage() {
  const router = useRouter();
  const [tab, setTab] = useState<'mine' | 'notices'>('mine');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<MyReport[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [openId, setOpenId] = useState<string | null>(null); // عنصر واحد مفتوح في كل مرة

  // الطعن (مرة واحدة لكل بند)
  const [appealFor, setAppealFor] = useState<Notice | null>(null);
  const [appealText, setAppealText] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealErr, setAppealErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { router.replace('/login'); return; }

    const [r, n] = await Promise.all([supabase.rpc('my_reports'), supabase.rpc('my_notices')]);

    if (r.error || n.error) setError('تعذّر تحميل البيانات. حاول لاحقًا.');
    setReports((r.data as MyReport[]) ?? []);
    setNotices((n.data as Notice[]) ?? []);
    setLoading(false);
  }, [router]);

  useEffect(() => { load(); }, [load]);

  async function submitAppeal() {
    if (!appealFor || appealBusy) return;
    setAppealBusy(true);
    setAppealErr(null);
    const { error: e } = await supabase.rpc('appeal_notice', {
      p_notice_id: appealFor.id,
      p_message: appealText.trim(),
    });
    setAppealBusy(false);
    if (e) {
      const m = String(e.message);
      setAppealErr(
        m.includes('appeal_exists')       ? 'قدّمت طعنًا على هذا البند من قبل — الطعن مرة واحدة فقط.'
        : m.includes('message_too_short') ? 'اكتب 10 أحرف على الأقل لشرح سبب الطعن.'
        : m.includes('notice_not_found')  ? 'هذا البند غير متاح للطعن.'
        : 'تعذّر إرسال الطعن، حاول لاحقًا.',
      );
      return;
    }
    setAppealFor(null);
    setAppealText('');
    load();
  }

  const active = reports.filter((r) => STATUS[r.status ?? 'pending']?.open ?? true).length;
  const done = reports.length - active;
  const needAttention = notices.filter(
    (n) => !n.withdrawn_at && n.kind !== 'restored' && n.kind !== 'reinstated' && n.severity !== 'notice',
  ).length;

  const card: React.CSSProperties = {
    borderRadius: 'var(--radius-md)', background: 'var(--bg-soft)',
    border: '1px solid var(--glass-border)', overflow: 'hidden',
  };

  const tabBtn = (key: 'mine' | 'notices', label: string, count: number) => (
    <button
      onClick={() => { setTab(key); setOpenId(null); }}
      style={{
        flex: 1, padding: 'var(--sp-3)', borderRadius: 'var(--radius-sm)', cursor: 'pointer',
        border: `1px solid ${tab === key ? 'var(--color-primary)' : 'var(--glass-border)'}`,
        background: tab === key ? 'var(--color-primary-xsoft)' : 'transparent',
        color: tab === key ? 'var(--text-main)' : 'var(--text-tertiary)',
        fontFamily: 'inherit', fontSize: 'var(--text-sm)', fontWeight: 700,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      }}
    >
      {label}
      {count > 0 && (
        <span style={{ minWidth: 20, height: 20, borderRadius: 99, padding: '0 6px', fontSize: 11, fontWeight: 800,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'var(--color-primary)', color: '#fff' }}>
          {count}
        </span>
      )}
    </button>
  );

  const pill = (text: string, color: string) => (
    <span style={{ padding: '2px 9px', borderRadius: 99, fontSize: 'var(--text-xs)', fontWeight: 700, color, background: `${color}1f`, whiteSpace: 'nowrap' }}>
      {text}
    </span>
  );

  const chevron = (open: boolean) => (
    <ChevronLeft size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0, transition: 'transform .2s', transform: open ? 'rotate(-90deg)' : 'none' }} />
  );

  return (
    <main style={{ minHeight: '100dvh', background: 'var(--bg-main)', paddingTop: 'var(--header-h-safe)', paddingBottom: 'calc(var(--nav-h-safe) + var(--sp-4))' }}>
      <PageHeader title="البلاغات والتنبيهات" fallbackRoute="/home" />

      <div style={{ maxWidth: 480, margin: '0 auto', padding: 'var(--sp-4)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)', direction: 'rtl' }}>

        <div style={{ display: 'flex', gap: 'var(--sp-2)' }}>
          {tabBtn('mine', 'بلاغاتي', active)}
          {tabBtn('notices', 'تنبيهات حسابي', needAttention)}
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--sp-8)' }}>
            <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.85, ease: 'linear' }}
              style={{ width: 28, height: 28, borderRadius: '50%', border: '2.5px solid var(--color-accent)', borderTopColor: 'transparent' }} />
          </div>
        ) : error ? (
          <div style={{ ...card, padding: 'var(--sp-4)', display: 'flex', gap: 'var(--sp-3)', alignItems: 'center', color: '#f87171', fontSize: 'var(--text-sm)' }}>
            <AlertTriangle size={18} /> {error}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {tab === 'mine' ? (
              <motion.div key="mine" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' }}>

                {reports.length === 0 ? (
                  <div style={{ ...card, padding: 'var(--sp-5)', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)', lineHeight: 'var(--lh-relaxed)' }}>
                    <Flag size={26} style={{ margin: '0 auto var(--sp-2)', display: 'block', opacity: 0.6 }} />
                    لم ترسل أي بلاغ بعد.
                    <br />يمكنك الإبلاغ عن مستخدم من قائمة ⋮ في صفحة ملفه الشخصي.
                  </div>
                ) : (
                  <>
                    <p style={{ margin: '0 2px', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                      آخر {reports.length} بلاغ · {active} قيد المتابعة · {done} مكتمل
                    </p>

                    {reports.map((r) => {
                      const st = STATUS[r.status ?? 'pending'] ?? STATUS.pending;
                      const StIcon = st.icon;
                      const isOpen = openId === r.id;
                      return (
                        <div key={r.id} style={card}>
                          <button
                            onClick={() => setOpenId(isOpen ? null : r.id)}
                            style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                              padding: 'var(--sp-3) var(--sp-4)', display: 'flex', alignItems: 'center', gap: 'var(--sp-3)', textAlign: 'right' }}
                          >
                            <span style={{ width: 34, height: 34, borderRadius: '50%', background: `${st.color}1f`, color: st.color,
                              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                              <StIcon size={16} />
                            </span>
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'block', fontSize: 'var(--text-sm)', fontWeight: 800, color: 'var(--text-main)',
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {REASON_LABELS[r.reason ?? ''] ?? r.reason ?? '—'}
                              </span>
                              <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginTop: 2 }}>
                                <span style={{ direction: 'ltr', display: 'inline-block' }}>{refLabel(r.ref_no, r.id)}</span> · {fmtDate(r.created_at)}
                              </span>
                            </span>
                            {pill(st.label, st.color)}
                            {chevron(isOpen)}
                          </button>

                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                                style={{ overflow: 'hidden' }}>
                                <div style={{ padding: '0 var(--sp-4) var(--sp-4)', borderTop: '1px solid var(--glass-border)' }}>
                                  {r.details && (
                                    <p style={{ margin: 'var(--sp-3) 0 0', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 'var(--lh-relaxed)', whiteSpace: 'pre-wrap' }}>
                                      {r.details}
                                    </p>
                                  )}
                                  <p style={{ margin: 'var(--sp-3) 0 0', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', lineHeight: 'var(--lh-relaxed)' }}>
                                    {(r.attachments_count ?? 0) > 0 ? `${r.attachments_count} لقطة شاشة مرفقة · ` : ''}
                                    {st.hint}
                                    {r.updated_at && r.updated_at !== r.created_at ? ` (آخر تحديث: ${fmtDate(r.updated_at)})` : ''}
                                  </p>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </>
                )}
              </motion.div>
            ) : (
              <motion.div key="notices" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' }}>

                {notices.length === 0 ? (
                  <div style={{ ...card, padding: 'var(--sp-5)', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)', lineHeight: 'var(--lh-relaxed)' }}>
                    <Check size={26} style={{ margin: '0 auto var(--sp-2)', display: 'block', color: '#22c55e' }} />
                    لا توجد تنبيهات أو إجراءات على حسابك. حسابك بحالة جيدة.
                  </div>
                ) : (
                  <>
                    <p style={{ margin: '0 2px', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                      آخر {notices.length} تنبيه
                    </p>

                    {notices.map((n) => {
                      const ns = noticeStyle(n);
                      const lift = n.kind === 'restored' || n.kind === 'reinstated';
                      const withdrawn = !!n.withdrawn_at;
                      const ap = n.appeal_status ? APPEAL_STATUS[n.appeal_status] : null;
                      const isOpen = openId === n.id;
                      return (
                        <div key={n.id} style={{ ...card, borderColor: `${ns.color}44`, opacity: withdrawn ? 0.65 : 1 }}>
                          <button
                            onClick={() => setOpenId(isOpen ? null : n.id)}
                            style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                              padding: 'var(--sp-3) var(--sp-4)', display: 'flex', alignItems: 'center', gap: 'var(--sp-3)', textAlign: 'right' }}
                          >
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'block', fontSize: 'var(--text-sm)', fontWeight: 800, color: 'var(--text-main)',
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {n.title}
                              </span>
                              <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginTop: 2 }}>
                                {fmtDate(n.created_at)}{withdrawn ? ' · ملغى' : ''}
                              </span>
                            </span>
                            {pill(ns.label, ns.color)}
                            {chevron(isOpen)}
                          </button>

                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                                style={{ overflow: 'hidden' }}>
                                <div style={{ padding: '0 var(--sp-4) var(--sp-4)', borderTop: '1px solid var(--glass-border)' }}>
                                  <p style={{ margin: 'var(--sp-3) 0 0', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 'var(--lh-relaxed)' }}>
                                    {n.message}
                                  </p>

                                  {!lift && !withdrawn && (
                                    <div style={{ marginTop: 'var(--sp-3)' }}>
                                      {ap ? (
                                        <>
                                          {pill(ap.label, ap.color)}
                                          {n.appeal_response && (
                                            <p style={{ margin: 'var(--sp-2) 0 0', fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', lineHeight: 'var(--lh-relaxed)' }}>
                                              رد الإشراف: {n.appeal_response}
                                            </p>
                                          )}
                                        </>
                                      ) : (
                                        <button
                                          onClick={() => { setAppealFor(n); setAppealText(''); setAppealErr(null); }}
                                          style={{ background: 'none', border: `1px solid ${ns.color}66`, color: ns.color, borderRadius: 99, padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 'var(--text-xs)', fontWeight: 700 }}
                                        >
                                          تقديم طعن (مرة واحدة)
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        )}

        {/* التواصل والملاحظات */}
        <div style={{ ...card, padding: 'var(--sp-4)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)' }}>
          <button
            onClick={() => router.push('/feedback/')}
            className="btn-premium"
            style={{ height: '3rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          >
            <MessageCircle size={18} /> إرسال ملاحظات أو شكوى
          </button>
          <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', lineHeight: 'var(--lh-relaxed)', textAlign: 'center' }}>
            للاعتراض على أي إجراء أو لأي استفسار، راسلنا على{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: 'var(--color-primary)', fontWeight: 700, direction: 'ltr', display: 'inline-block' }}>
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </div>

      {/* نافذة الطعن */}
      {appealFor && (
        <div
          onClick={() => !appealBusy && setAppealFor(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
            style={{ width: '100%', maxWidth: 400, background: 'var(--bg-elevated)', border: '1px solid var(--glass-border)', borderRadius: 22, padding: 20, boxShadow: 'var(--shadow-deep)' }}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: 'var(--text-base)', fontWeight: 800, color: 'var(--text-main)' }}>
              تقديم طعن
            </h3>
            <p style={{ margin: '0 0 var(--sp-3)', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', lineHeight: 'var(--lh-relaxed)' }}>
              «{appealFor.title}» — لكل بند طعن واحد فقط، فاشرح موقفك بوضوح.
            </p>
            <textarea
              value={appealText}
              onChange={(e) => setAppealText(e.target.value.slice(0, 1000))}
              placeholder="لماذا تعتقد أن هذا القرار غير صحيح؟"
              style={{ width: '100%', minHeight: '7rem', resize: 'none', borderRadius: 'var(--radius-md)', padding: 'var(--sp-3)', background: 'var(--glass-bg)', border: '1px solid var(--border-soft)', color: 'var(--text-main)', fontSize: 'var(--text-sm)', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', lineHeight: 'var(--lh-relaxed)' }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', margin: '4px 0 var(--sp-3)' }}>
              <span>{appealText.trim().length > 0 && appealText.trim().length < 10 ? 'اكتب 10 أحرف على الأقل' : ''}</span>
              <span>{appealText.length}/1000</span>
            </div>
            {appealErr && (
              <p style={{ margin: '0 0 var(--sp-3)', fontSize: 'var(--text-xs)', color: '#f87171', fontWeight: 700 }}>{appealErr}</p>
            )}
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={submitAppeal}
                disabled={appealBusy || appealText.trim().length < 10}
                className="btn-premium"
                style={{ flex: 1, height: 44, opacity: appealBusy || appealText.trim().length < 10 ? 0.6 : 1 }}
              >
                {appealBusy ? 'جاري الإرسال...' : 'إرسال الطعن'}
              </button>
              <button
                onClick={() => setAppealFor(null)}
                disabled={appealBusy}
                style={{ flex: 1, height: 44, borderRadius: 14, border: '1px solid var(--glass-border)', background: 'transparent', color: 'var(--text-main)', fontFamily: 'inherit', fontWeight: 700, cursor: 'pointer' }}
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
