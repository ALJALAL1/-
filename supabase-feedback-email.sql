-- مرافق عمدة الأحكام: إظهار إيميل صاحب المقترح/الشكوى لإدارة التطبيق للرد
-- لا يُنفَّذ على الإنتاج إلا بعد عرض التحديث على إسلام وموافقته ثم موافقة جلال.
-- الترتيب: انشر نص الخصوصية/الإرسال الجديد مع هذا SQL في نفس الإصدار، ولا تملأ الرسائل القديمة رجعيًا.

alter table public.feedback
  add column if not exists email text;

alter table public.feedback
  drop constraint if exists feedback_email_format;
alter table public.feedback
  add constraint feedback_email_format
  check (
    email is null
    or (
      char_length(email) between 3 and 254
      and email = lower(btrim(email))
      and position('@' in email) > 1
    )
  );

-- الإيميل والاسم يُفرضان من auth.users داخل الخادم، وأي قيمة يرسلها العميل تُستبدل.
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

  select
    coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), 'طالب عمدة الأحكام'),
    nullif(lower(btrim(u.email)), '')
    into new.display_name, new.email
    from auth.users u
   where u.id = new.user_id;

  if not found then
    raise exception 'account not found';
  end if;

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

-- لا قراءة من العميل أبدًا؛ الإدارة تقرأ بمفتاح الخدمة من الخادم/اللوحة الخاصة فقط.
alter table public.feedback enable row level security;
revoke all on public.feedback from public, anon;
grant insert on public.feedback to authenticated;
grant select on public.feedback to service_role;

-- تحقق قراءة فقط بعد التنفيذ المعتمد:
-- select column_name from information_schema.columns
--  where table_schema='public' and table_name='feedback' and column_name='email';
