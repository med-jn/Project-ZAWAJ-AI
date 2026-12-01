-- ══════════════════════════════════════════════════════════════
-- ⚠️ لا تُنفَّذ الآن. نفّذها فقط بعد أن يصبح الإصدار الجديد (SSV) هو
-- الوحيد المسموح به (تحديث إجباري عبر update-info.json أو انتشار كامل).
--
-- لماذا؟ الإصدار المنشور حالياً (versionCode 353) يستدعي claim_ad_reward
-- مباشرة من التطبيق، ومعناها أن أي مستخدم يستطيع استدعاءها دون مشاهدة أي
-- إعلان. هذا السكربت يغلق الثغرة نهائياً لكنه يوقف المكافآت في الإصدارات
-- القديمة.
-- ══════════════════════════════════════════════════════════════
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'claim_ad_reward'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    raise notice 'revoked: %', r.sig;
  end loop;
end $$;
