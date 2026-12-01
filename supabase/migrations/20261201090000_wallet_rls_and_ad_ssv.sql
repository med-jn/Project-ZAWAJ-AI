-- ══════════════════════════════════════════════════════════════
-- ZAWAJ AI — 2026-12-01
--  1) إصلاح قراءة الرصيد: سياسة SELECT على wallets (كانت مفقودة)
--  2) نظام مكافآت الإعلانات المحمي بـ AdMob Server-Side Verification
--
-- آمن للتشغيل أكثر من مرة (idempotent).
-- ملاحظة: هذا الملف لا يلغي claim_ad_reward القديمة عمداً، كي لا ينكسر
-- الإصدار المنشور حالياً. الإلغاء في supabase/manual/ يُنفَّذ لاحقاً.
-- ══════════════════════════════════════════════════════════════

-- ── 1) wallets: كل مستخدم يقرأ صفّه فقط ─────────────────────────
alter table public.wallets enable row level security;
grant select on public.wallets to authenticated;

drop policy if exists wallets_select_own on public.wallets;
create policy wallets_select_own on public.wallets
  for select to authenticated
  using (id = auth.uid());

-- Realtime (يتجاهل الجدول إن كان مضافاً أصلاً)
do $$
begin
  begin
    alter publication supabase_realtime add table public.wallets;
  exception
    when duplicate_object then null;
    when others then raise notice 'wallets realtime: %', sqlerrm;
  end;
  begin
    alter publication supabase_realtime add table public.gift_transactions;
  exception
    when duplicate_object then null;
    when others then raise notice 'gift_transactions realtime: %', sqlerrm;
  end;
end $$;

-- ── 2) سجل أحداث مكافآت الإعلانات ───────────────────────────────
-- transaction_id فريد: AdMob يعطي كل مشاهدة رقماً لا يتكرر، فلا يمكن
-- منح المكافأة مرتين لنفس المشاهدة (حتى لو أُعيد إرسال الطلب).
create table if not exists public.ad_reward_events (
  id             uuid primary key default gen_random_uuid(),
  transaction_id text        not null unique,
  user_id        uuid        not null references auth.users(id) on delete cascade,
  ad_unit        text,
  is_bonus       boolean     not null default false,
  status         text        not null
                   check (status in ('granted', 'rejected_cap', 'rejected_bonus')),
  amount         int         not null default 0,
  created_at     timestamptz not null default now()
);

create index if not exists ad_reward_events_user_created_idx
  on public.ad_reward_events (user_id, created_at desc);

alter table public.ad_reward_events enable row level security;
revoke all on public.ad_reward_events from anon, authenticated;
grant select on public.ad_reward_events to authenticated;

-- المستخدم يقرأ أحداثه فقط (لعرض حالة التأكيد في التطبيق). لا كتابة إطلاقاً.
drop policy if exists ad_reward_events_select_own on public.ad_reward_events;
create policy ad_reward_events_select_own on public.ad_reward_events
  for select to authenticated
  using (user_id = auth.uid());

-- ── 3) دالة المنح — تُستدعى من Edge Function (service_role) فقط ──
-- كل القواعد هنا على الخادم. عدّل الثوابت التالية بحرية:
create or replace function public.grant_ad_reward_ssv(
  p_user_id        uuid,
  p_transaction_id text,
  p_ad_unit        text,
  p_is_bonus       boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_amount_normal constant int      := 3;                      -- مكافأة الإعلان العادي
  c_amount_bonus  constant int      := 3;                      -- مكافأة الإعلان الإضافي
  c_daily_cap     constant int      := 20;                     -- أقصى عدد إعلانات مكافأة باليوم
  c_bonus_window  constant interval := interval '10 minutes';  -- مدة صلاحية الإعلان الإضافي
  c_tz            constant text     := 'Africa/Tunis';

  v_status  text := 'granted';
  v_amount  int  := 0;
  v_today   date := (now() at time zone 'Africa/Tunis')::date;
  v_count   int;
  v_base    uuid;
  v_balance int;
begin
  if p_user_id is null or p_transaction_id is null or length(p_transaction_id) = 0 then
    return jsonb_build_object('success', false, 'error', 'bad_args');
  end if;

  -- تسلسل الطلبات المتزامنة لنفس المستخدم (يمنع تجاوز السقف بطلبات متوازية)
  perform pg_advisory_xact_lock(hashtextextended('ad_reward:' || p_user_id::text, 0));

  -- idempotent: نفس المشاهدة لا تُمنح مرتين
  if exists (select 1 from public.ad_reward_events where transaction_id = p_transaction_id) then
    return jsonb_build_object('success', true, 'duplicate', true);
  end if;

  -- السقف اليومي
  select count(*) into v_count
  from public.ad_reward_events
  where user_id = p_user_id
    and status = 'granted'
    and (created_at at time zone c_tz)::date = v_today;

  if v_count >= c_daily_cap then
    v_status := 'rejected_cap';

  elsif p_is_bonus then
    -- المكافأة الإضافية تتطلب إعلاناً عادياً مُكافأً قبل أقل من 10 دقائق
    -- ولم تُستهلك بعد بإعلان إضافي سابق.
    select e.id into v_base
    from public.ad_reward_events e
    where e.user_id = p_user_id
      and not e.is_bonus
      and e.status = 'granted'
      and e.created_at > now() - c_bonus_window
      and not exists (
        select 1 from public.ad_reward_events b
        where b.user_id = p_user_id
          and b.is_bonus
          and b.status = 'granted'
          and b.created_at > e.created_at
      )
    order by e.created_at desc
    limit 1;

    if v_base is null then
      v_status := 'rejected_bonus';
    end if;
  end if;

  if v_status = 'granted' then
    v_amount := case when p_is_bonus then c_amount_bonus else c_amount_normal end;
  end if;

  insert into public.ad_reward_events (transaction_id, user_id, ad_unit, is_bonus, status, amount)
  values (p_transaction_id, p_user_id, p_ad_unit, p_is_bonus, v_status, v_amount);

  if v_status <> 'granted' then
    return jsonb_build_object('success', true, 'status', v_status);
  end if;

  update public.wallets
     set balance_free = coalesce(balance_free, 0) + v_amount,
         updated_at   = now()
   where id = p_user_id
  returning balance_free into v_balance;

  if v_balance is null then
    raise exception 'wallet_not_found'; -- يتراجع سطر الحدث أيضاً
  end if;

  insert into public.gift_transactions
    (user_id, action, target_id, amount, balance_after, source, notes)
  values
    (p_user_id, 'admob', null, v_amount, v_balance, 'admob',
     'مكافأة مشاهدة إعلان — +' || v_amount || ' نقاط');

  return jsonb_build_object(
    'success', true, 'status', 'granted',
    'added', v_amount, 'balance_free', v_balance
  );
end;
$$;

revoke all on function public.grant_ad_reward_ssv(uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.grant_ad_reward_ssv(uuid, text, text, boolean)
  to service_role;
