-- مرافق عمدة الأحكام: إصلاحات تدقيق 2026-12-23
-- لا يُنفَّذ على الإنتاج إلا بعد موافقة جلال وإسلام. آمن لإعادة التشغيل قدر الإمكان.
-- الترتيب: شغّل هذا الملف أولًا، ثم ادمج/انشر كود التطبيق المحدّث.

-- 1) بيانات مزامنة الحذف (tombstones) حتى لا تعود الحالات الملغاة من جهاز آخر
alter table public.user_progress
  add column if not exists progress_meta jsonb not null default '{}'::jsonb;

alter table public.user_progress
  drop constraint if exists user_progress_meta_object;
alter table public.user_progress
  add constraint user_progress_meta_object
  check (jsonb_typeof(progress_meta) = 'object' and pg_column_size(progress_meta) <= 131072);

-- 2) ربط الزيارات بالحساب حتى تُحذف معه، ومنع انتحال الاسم والإغراق
alter table public.visits
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

create index if not exists visits_user_id_created_at_idx
  on public.visits (user_id, created_at desc);
create index if not exists visits_created_at_idx
  on public.visits (created_at desc);

alter table public.visits enable row level security;
revoke all on public.visits from public, anon;
grant insert on public.visits to authenticated;
-- قراءة الإدارة للوحة الزوار تبقى بمفتاح الخدمة من الخادم فقط، لا من العميل.

drop policy if exists "visits_insert_own" on public.visits;
create policy "visits_insert_own"
on public.visits for insert
to authenticated
with check (auth.uid() = user_id);

-- فرض الاسم الحقيقي من حساب المستخدم وحد المعدل، مهما أرسل العميل
create or replace function public.umdat_guard_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'login required';
  end if;
  new.user_id := (select auth.uid());
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), 'طالب عمدة الأحكام')
    into new.name
    from auth.users u
   where u.id = new.user_id;
  select count(*) into recent_count
    from public.visits v
   where v.user_id = new.user_id
     and v.created_at > now() - interval '1 hour';
  if recent_count >= 30 then
    raise exception 'visit rate limit';
  end if;
  return new;
end;
$$;

drop trigger if exists visits_guard on public.visits;
create trigger visits_guard
before insert on public.visits
for each row execute function public.umdat_guard_visit();

-- 3) فرض اسم صاحب المقترح وحد المعدل ومنع التكرار السريع
create or replace function public.umdat_guard_feedback()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent_count integer;
begin
  if (select auth.uid()) is null or new.user_id is distinct from (select auth.uid()) then
    raise exception 'login required';
  end if;
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), 'طالب عمدة الأحكام')
    into new.display_name
    from auth.users u
   where u.id = new.user_id;
  select count(*) into recent_count
    from public.feedback f
   where f.user_id = new.user_id
     and f.created_at > now() - interval '1 day';
  if recent_count >= 10 then
    raise exception 'feedback rate limit';
  end if;
  if exists (
    select 1 from public.feedback f
     where f.user_id = new.user_id
       and f.message = new.message
       and f.created_at > now() - interval '10 minutes'
  ) then
    raise exception 'duplicate feedback';
  end if;
  return new;
end;
$$;

drop trigger if exists feedback_guard on public.feedback;
create trigger feedback_guard
before insert on public.feedback
for each row execute function public.umdat_guard_feedback();

-- فرض اسم التقدم من الحساب أيضًا
create or replace function public.umdat_guard_progress_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), new.display_name)
    into new.display_name
    from auth.users u
   where u.id = new.user_id;
  return new;
end;
$$;

drop trigger if exists user_progress_guard_name on public.user_progress;
create trigger user_progress_guard_name
before insert or update on public.user_progress
for each row execute function public.umdat_guard_progress_name();

-- 4) حذف الحساب ذاتيًا: بلا معاملات، والهدف دائمًا صاحب الجلسة فقط.
-- حذف auth.users يتتالى على user_progress وfeedback وvisits المرتبطة.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'login required';
  end if;
  delete from auth.users where id = (select auth.uid());
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ملاحظات تشغيل للإدارة (لا تُنفَّذ تلقائيًا):
-- * فعّل في Supabase Auth: حد كلمة مرور 8 على الأقل وحماية كلمات المرور المسربة إن توفرت بالخطة.
-- * تأكيد الإيميل معطّل بقرار إسلام لتسهيل دخول الطلاب؛ تفعيله يرفع الأمان لكنه يضيف خطوة.
-- * صدّر جداول visits/feedback/user_progress دوريًا نسخة احتياطية خارج المشروع.
-- * الزيارات القديمة بلا user_id لا تُحذف تلقائيًا مع الحساب؛ نظّفها دوريًا بقرار الإدارة.
