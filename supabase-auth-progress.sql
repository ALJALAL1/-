-- مرافق عمدة الأحكام: حسابات الطلاب، حفظ التقدم، والمقترحات والشكاوى
-- شغّل هذا الملف مرة واحدة في Supabase SQL Editor داخل مشروع hamawiyya-quiz.
-- آمن لإعادة التشغيل قدر الإمكان: لا يحذف الجداول أو البيانات الموجودة.

create extension if not exists pgcrypto;

-- التحقق من شكل حالات الأحاديث: مفاتيح 1..414 وقيم done/weak فقط.
-- ملاحظة إصلاح (2026-12-22): النسخة الأولى سمّت المعامل value فتعارض مع عمود
-- jsonb_each المسمى value أيضًا، فكانت الدالة تقع في الاستثناء وترجع false
-- لكل الحالات، فيُرفض كل حفظ للتقدم بقيد user_progress_states_valid.
-- الصيغة القابلة لإعادة التشغيل: CREATE OR REPLACE يرفض تغيير اسم معامل
-- موجود (من value إلى p_states)، فيبقى اسم المعامل value كما هو، ويُستخدم
-- اسم مستعار داخلي p_states مع أعمدة k/v لتفادي التعارض. هذه هي الصيغة
-- المطبقة فعليًا في Supabase؛ أعد تشغيل هذا الملف في SQL Editor عند الحاجة،
-- وبقيته آمنة لإعادة التشغيل.
create or replace function public.umdat_valid_states(value jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  p_states alias for value;
  item record;
begin
  if p_states is null or jsonb_typeof(p_states) <> 'object' then
    return false;
  end if;
  for item in select e.key as k, e.value as v from jsonb_each(p_states) as e
  loop
    if item.k !~ '^[0-9]+$'
       or item.k::integer < 1
       or item.k::integer > 414
       or jsonb_typeof(item.v) <> 'string'
       or (item.v #>> '{}') not in ('done', 'weak') then
      return false;
    end if;
  end loop;
  return true;
exception when others then
  return false;
end;
$$;

create table if not exists public.user_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  states jsonb not null default '{}'::jsonb,
  logs jsonb not null default '[]'::jsonb,
  deadline text not null default '5 شوال',
  target integer not null default 11,
  client_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_progress_display_name_len check (char_length(display_name) <= 60),
  constraint user_progress_states_valid check (public.umdat_valid_states(states)),
  constraint user_progress_logs_array check (jsonb_typeof(logs) = 'array' and jsonb_array_length(logs) <= 1000),
  constraint user_progress_deadline_len check (char_length(deadline) between 1 and 80),
  constraint user_progress_target_range check (target between 1 and 50),
  constraint user_progress_size check (pg_column_size(states) + pg_column_size(logs) <= 262144)
);

create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null default '',
  kind text not null,
  message text not null,
  created_at timestamptz not null default now(),
  constraint feedback_display_name_len check (char_length(display_name) <= 60),
  constraint feedback_kind_valid check (kind in ('اقتراح', 'شكوى', 'ملاحظة')),
  constraint feedback_message_len check (char_length(btrim(message)) between 3 and 1000)
);

create index if not exists feedback_created_at_idx on public.feedback (created_at desc);
create index if not exists feedback_user_id_idx on public.feedback (user_id, created_at desc);

create or replace function public.umdat_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_progress_touch_updated_at on public.user_progress;
create trigger user_progress_touch_updated_at
before update on public.user_progress
for each row execute function public.umdat_touch_updated_at();

alter table public.user_progress enable row level security;
alter table public.feedback enable row level security;

-- لا قراءة أو كتابة للزوار غير المسجلين من العميل.
revoke all on public.user_progress from public, anon;
revoke all on public.feedback from public, anon;
grant select, insert, update on public.user_progress to authenticated;
grant insert on public.feedback to authenticated;
grant usage, select on sequence public.feedback_id_seq to authenticated;

drop policy if exists "user_progress_select_own" on public.user_progress;
create policy "user_progress_select_own"
on public.user_progress for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "user_progress_insert_own" on public.user_progress;
create policy "user_progress_insert_own"
on public.user_progress for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "user_progress_update_own" on public.user_progress;
create policy "user_progress_update_own"
on public.user_progress for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

-- الطالب يرسل رسالته بمعرّفه فقط، ولا توجد سياسة قراءة من العميل:
-- قراءة المقترحات والشكاوى للإدارة من Supabase Table Editor فقط.
drop policy if exists "feedback_insert_own" on public.feedback;
create policy "feedback_insert_own"
on public.feedback for insert
to authenticated
with check (auth.uid() = user_id);

-- ملاحظة: جدول public.visits الحالي لا يتغير هنا، ولوحة الزوار تبقى كما هي.
