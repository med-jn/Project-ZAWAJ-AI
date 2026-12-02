/**
 * 📁 lib/services/adDiagnostics.ts — ZAWAJ AI (ملف جديد، منطق خالص بلا اعتماديات)
 * يفسّر نتائج اختبارات تحميل الإعلانات ويصوغ تقريراً نصياً قابلاً للنسخ.
 */
export type AdKind = 'rewarded' | 'interstitial';

export interface TestResult {
  id:      'rew-test' | 'rew-real' | 'int-test' | 'int-real';
  label:   string;
  kind:    AdKind;
  unit:    string;
  ok?:     boolean;   // undefined = لم يُشغَّل بعد
  ms?:     number;
  code?:   string;
  message?: string;
}

export interface Verdict {
  level:   'idle' | 'ok' | 'warn' | 'bad';
  title:   string;
  details: string[];
}

const by = (rs: TestResult[], id: TestResult['id']) => rs.find(r => r.id === id);
const done = (r?: TestResult) => !!r && r.ok !== undefined;

export function verdict(rs: TestResult[]): Verdict {
  const rt = by(rs, 'rew-test'), rr = by(rs, 'rew-real');
  const it = by(rs, 'int-test'), ir = by(rs, 'int-real');

  if (![rt, rr, it, ir].every(done)) {
    return { level: 'idle', title: 'اضغط «شغّل الاختبار» ثم صوّر الشاشة.', details: [] };
  }

  // 1) حتى إعلانات Google التجريبية لا تُحمَّل → مشكلة الجهاز/الشبكة
  if (!rt!.ok && !it!.ok) {
    return {
      level: 'bad',
      title: 'حتى إعلانات Google التجريبية لا تُحمَّل على هذا الهاتف',
      details: [
        'المشكلة في الجهاز أو الشبكة وليست في حسابك ولا في معرّفات الوحدات.',
        'عطّل VPN و«DNS الخاص» (الإعدادات ← الشبكة ← DNS الخاص ← إيقاف أو تلقائي) وأي مانع إعلانات.',
        'تأكد من خدمات Google Play (حدّثها) ومن صحة التاريخ والوقت على الهاتف.',
        'جرّب شبكة أخرى (بيانات الهاتف بدل الواي فاي).',
      ],
    };
  }

  // 2) التجريبي يعمل لكن الحقيقي يفشل (الحالة المتوقعة عندك)
  if (rt!.ok && !rr!.ok) {
    const msg  = (rr!.message ?? '').toLowerCase();
    const code = rr!.code ?? '';

    if (/no ad config/.test(msg)) {
      return {
        level: 'bad',
        title: 'AdMob لا يعرف معرّف وحدة المكافأة هذا («No ad config»)',
        details: [
          `المعرّف المضمَّن في البناء: ${rr!.unit}`,
          'قارنه حرفياً بالمعرّف في AdMob ← Apps ← تطبيقك ← Ad units ← وحدة المكافأة.',
          'تأكد أن نوع الوحدة Rewarded (وليس Interstitial أو Rewarded interstitial) وأنها تابعة لتطبيق ZAWAJ AI نفسه.',
          'افحص ملفات البيئة: .env.production و.env.local يتغلبان على .env عند next build.',
          'وحدة أُنشئت قبل أقل من ساعات قد لا تُعرف بعد (قد يلزم حتى 24 ساعة).',
        ],
      };
    }
    if (/no fill/.test(msg) || code === '3') {
      return {
        level: 'bad',
        title: 'وحدتك الحقيقية تعيد «No fill» بينما الاختبارية تعمل',
        details: [
          'الشبكة والـ SDK سليمان؛ AdMob نفسه لا يخدم إعلاناً لهذه الوحدة/التطبيق/الحساب.',
          'AdMob ← Apps: حالة التطبيق يجب أن تكون Ready (لا Requires review) ومربوطاً بصفحته في Google Play.',
          'AdMob ← Policy center وAccount: لا قيود ولا «ad serving limited»، وإعدادات الدفع/التحقق مكتملة.',
          'AdMob ← Reports ← فلتر وحدة المكافأة: هل Requests > 0 مع Match rate = 0%؟ (يؤكد أن الطلبات تصل ولا تُملأ).',
          'الهاتف المسجَّل كجهاز اختبار يستلم إعلانات تجريبية دائماً، فنجاحه لا يثبت أن الإعلانات الحقيقية تعمل.',
        ],
      };
    }
    if (code === 'TIMEOUT') {
      return { level: 'warn', title: 'انتهت المهلة دون رد من AdMob', details: ['أعد المحاولة؛ إن تكرر فالمشكلة شبكة.'] };
    }
    return {
      level: 'bad',
      title: `فشل تحميل وحدتك الحقيقية (رمز ${code || '؟'})`,
      details: [`الرسالة: ${rr!.message ?? '—'}`, 'أرسل لقطة هذه الصفحة كما هي.'],
    };
  }

  // 3) المكافأة سليمة لكن Interstitial الحقيقي لا يعمل
  if (rr!.ok && !ir!.ok) {
    return {
      level: 'warn',
      title: 'وحدة المكافأة تعمل، لكن وحدة Interstitial الحقيقية تفشل',
      details: [`الرمز ${ir!.code ?? '؟'}: ${ir!.message ?? '—'}`, 'راجع معرّف وحدة Interstitial في AdMob وفي ملف البيئة.'],
    };
  }

  // 4) الكل ينجح
  return {
    level: 'ok',
    title: 'كل الإعلانات تُحمَّل بنجاح على هذا الهاتف',
    details: [
      'إن كان هذا هاتفاً غير مسجَّل كجهاز اختبار: وحدتك الحقيقية تعمل، والمشكلة السابقة مؤقتة أو في نسخة قديمة.',
      'إن كان مسجَّلاً كجهاز اختبار: النتيجة تجريبية ولا تثبت شيئاً عن الإعلانات الحقيقية.',
    ],
  };
}

export function buildReport(info: Record<string, string>, rs: TestResult[]): string {
  const lines: string[] = ['== ZAWAJ AD DIAGNOSTIC =='];
  for (const [k, v] of Object.entries(info)) lines.push(`${k}: ${v}`);
  lines.push('');
  for (const r of rs) {
    const st = r.ok === undefined ? 'NOT RUN' : r.ok ? `OK (${r.ms}ms)` : `FAIL code=${r.code} msg="${r.message}" (${r.ms}ms)`;
    lines.push(`[${r.id}] ${r.label}`, `   unit: ${r.unit}`, `   ${st}`);
  }
  const v = verdict(rs);
  lines.push('', `VERDICT: ${v.title}`);
  return lines.join('\n');
}
