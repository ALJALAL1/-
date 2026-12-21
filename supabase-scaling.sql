-- تحسينات قاعدة بيانات اختبار الحموية عند كثرة المستخدمين
-- الصق هذا كاملاً في: Supabase Dashboard > SQL Editor > New query ثم Run
-- آمن للتشغيل أكثر من مرة.

-- 1) فهارس: الترتيب حسب الوقت (أكثر استعلام تستخدمه) والبحث بالاسم
create index if not exists results_created_at_idx
  on public.results (created_at desc);
create index if not exists results_name_idx
  on public.results (name);

-- 2) منع الدرجات المستحيلة من قاعدة البيانات نفسها، لا من الصفحة فقط
--    (لو أرسل أحد طلباً مباشراً متجاوزاً الصفحة)
alter table public.results
  drop constraint if exists results_score_within_total;
alter table public.results
  add constraint results_score_within_total check (score <= total);

-- 3) عرض النتائج بصفحات: 20 نتيجة فقط في كل مرة، والأعمدة المطلوبة فقط
--    غيّر رقم OFFSET للصفحة التالية: 0 ثم 20 ثم 40 ...
-- select name, score, total, created_at
-- from public.results
-- order by created_at desc
-- limit 20 offset 0;

-- 4) تنظيف تلقائي اختياري: حذف النتائج الأقدم من سنة
--    شغّله يدوياً مرة كل فترة، أو فعّل pg_cron من Database > Extensions وجدوله.
-- delete from public.results where created_at < now() - interval '1 year';

-- ملاحظات:
-- * لا حاجة لـ Connection Pooling هنا: الصفحة تتصل عبر PostgREST
--   وهو يدير تجميع الاتصالات بنفسه. الـ Pooling يلزم فقط عند اتصال
--   خادمك مباشرة بـ Postgres، ولا يوجد خادم في هذا التطبيق.
-- * النسخ الاحتياطي التلقائي غير موجود في الخطة المجانية.
--   للنسخ اليدوي: Table Editor > results > Export as CSV، واحتفظ بالملف.
--   لتجربة الاستعادة: أنشئ مشروعاً تجريبياً، أنشئ الجدول، ثم Import للملف.
