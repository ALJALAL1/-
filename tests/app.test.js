const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const auth = fs.readFileSync(path.join(root, 'name-gate.js'), 'utf8');
const tasmee = fs.readFileSync(path.join(root, 'tasmee.js'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'supabase-auth-progress.sql'), 'utf8');

// لا دورات في الواجهة، وفيه تبويب المتون القادمة والتحية والمقترحات
for (const gone of ['الدورة الأولى', 'الدورة الثانية', 'الدورة الثالثة', 'خطة الإتقان', 'id="cycle"', 'id="browseCycle"']) {
  assert(!index.includes(gone), `بقي في الواجهة: ${gone}`);
}
for (const needed of ['متون علمية قادمة قريبًا', 'id="userGreeting"', 'المقترحات والشكاوى', 'id="feedbackForm"', 'تسجيل الخروج', 'نسيت كلمة المرور؟']) {
  assert(index.includes(needed), `ناقص من الواجهة: ${needed}`);
}
assert(index.includes('dir="rtl"'));
assert(index.includes('#10291F') && index.includes('#F3EDE2') && index.includes('#B08A3C'));
assert(index.includes('IBM Plex Sans Arabic') && index.includes('Amiri'));
assert(!/sb_secret/.test(index + auth + tasmee), 'وجد مفتاح سري في العميل');
assert(!/localStorage\.setItem\([^)]*password/i.test(auth), 'كلمة المرور تُحفظ محليًا');
assert(auth.includes("'Content-Profile':'public'") && auth.includes("'Accept-Profile':'public'"));
assert(auth.includes('/auth/v1/signup') && auth.includes('grant_type=password') && auth.includes('/auth/v1/recover'));
assert(auth.includes('/rest/v1/user_progress') && auth.includes('/rest/v1/feedback') && auth.includes('/rest/v1/visits'));
assert(auth.includes("'مرحبًا، '+name"));
assert(sw.includes('umdat-app-v24'));
// إصلاح 1.1.1: لا قراءة آلية ولا يوتيوب؛ سماع بشري بمقاطع مأذونة فقط، وبطاقات لا تخرج عن الشاشة
assert(!tasmee.includes('youtube-nocookie') && !index.includes('youtube'));
assert(!tasmee.includes('speechSynthesis') && !index.includes('صوت جهازك'));
assert(tasmee.includes('audio-segments.json') && tasmee.includes('playCurrentSegment') && index.includes('id="ts-audio"'));
assert(index.includes('عبد الله الراشد') && index.includes('a-alqasim.com/books/080201alumdatufilahkaam'));
const segments = JSON.parse(fs.readFileSync(path.join(root, 'audio-segments.json'), 'utf8'));
assert(segments.source.permission === 'pending' && Object.keys(segments.segments).length === 0, 'لا مقاطع صوتية قبل إذن الجهة المالكة');
assert(!sw.includes("'./audio-segments.json'"), 'مقاطع الصوت خارج كاش القشرة لتحديث فوري');
assert(index.includes('grid-template-columns:minmax(0,1fr)') && index.includes('.ts-preview') && index.includes('min-width:0') && index.includes('overflow-x:clip'));
assert(!index.includes('تسميع باب كامل') && !tasmee.includes('ts-chapter-start'));
assert(index.includes('Version 1.1.2') && index.includes('id="whatsNew"') && index.includes('id="ts-search"') && index.includes('id="ts-list"'));
// أيقونات PWA: PNG في المانيفست والواجهة وقشرة التخزين
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
const iconBy = src => manifest.icons.find(i => i.src === src);
assert(iconBy('./icon-192.png') && iconBy('./icon-192.png').sizes === '192x192' && iconBy('./icon-192.png').purpose === 'any');
assert(iconBy('./icon-512.png') && iconBy('./icon-512.png').sizes === '512x512' && iconBy('./icon-512.png').purpose === 'any');
assert(iconBy('./icon-maskable-512.png') && iconBy('./icon-maskable-512.png').sizes === '512x512' && iconBy('./icon-maskable-512.png').purpose === 'maskable');
assert(index.includes('<link rel="apple-touch-icon" href="apple-touch-icon.png">'));
assert(index.includes('href="icon-192.png"'));
for (const p of ['./icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png']) assert(sw.includes(p), `الأيقونة خارج قشرة التخزين: ${p}`);
// SEO: الرابط الرسمي Vercel وتحويل الرابط القديم
assert(index.includes('<link rel="canonical" href="https://murafiq-umdat-al-ahkam.vercel.app/">'));
assert(index.includes('<meta property="og:url" content="https://murafiq-umdat-al-ahkam.vercel.app/">'));
assert(index.includes('<meta property="og:image" content="https://murafiq-umdat-al-ahkam.vercel.app/og-image.png">'));
assert(index.includes('name="twitter:title"') && index.includes('name="twitter:description"') && index.includes('name="twitter:image"'));
assert(index.includes('application/ld+json') && index.includes('"WebApplication"'));
assert(index.includes("location.hostname==='aljalal1.github.io'") && index.includes('murafiq-umdat-al-ahkam.vercel.app'));
assert(fs.readFileSync(path.join(root, 'robots.txt'), 'utf8').includes('Sitemap: https://murafiq-umdat-al-ahkam.vercel.app/sitemap.xml'));
assert(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').includes('<loc>https://murafiq-umdat-al-ahkam.vercel.app/</loc>'));
assert(!tasmee.includes('data.states[cycle'));
assert(tasmee.includes('data.states[current.n] = state'));

// منطق ترحيل الدورات والدمج المحلي/السيرفر من كود index نفسه
const start = index.indexOf('function defaultData()');
const end = index.indexOf('let loadWarning=', start);
const pure = index.slice(start, end);
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(pure + '\nthis.api={defaultData,normalizeData,mergeProgress,isValidBackup,touchState};', sandbox);
const { defaultData, normalizeData, mergeProgress, isValidBackup, touchState } = sandbox.api;
const migrated = normalizeData({
  states: [{ 1: 'weak', 2: 'done', 999: 'done' }, { 1: 'done', 3: 'weak' }, { 3: 'weak', 4: 'done' }],
  logs: [{ date: 'اليوم', summary: 'الدورة 2: تم تسجيل حديث', nums: [1], weak: [] }],
  deadline: '5 شوال', target: 11
});
assert.deepStrictEqual({ ...migrated.states }, { 1: 'done', 2: 'done', 3: 'weak', 4: 'done' });
assert.strictEqual(migrated.logs[0].summary, 'تم تسجيل حديث');
const merged = mergeProgress(
  { states: { 1: 'weak', 2: 'done' }, logs: [{ date: 'أ', summary: 'محلي', nums: [2], weak: [] }], updatedAt: 10 },
  { states: { 1: 'done', 3: 'weak' }, logs: [{ date: 'ب', summary: 'سيرفر', nums: [1], weak: [] }], updatedAt: 20 }
);
assert.deepStrictEqual({ ...merged.states }, { 1: 'done', 2: 'done', 3: 'weak' });
assert.strictEqual(merged.logs.length, 2);
assert(isValidBackup({ states: [{}, {}, {}], logs: [] }));
assert(isValidBackup({ states: { 1: 'done' }, logs: [] }));
assert(!isValidBackup({ states: { 1: 'maybe' }, logs: [] }));


// علامات الحذف: إلغاء متقن ومسح كلي لا يعودان من جهاز آخر
const devA = defaultData(); touchState(devA, 5, 'done', 1000); devA.updatedAt = 1000;
const devB = JSON.parse(JSON.stringify(devA)); touchState(devB, 5, null, 2000); devB.updatedAt = 2000;
assert.strictEqual(mergeProgress(devA, devB).states[5], undefined, 'الحالة المحذوفة عادت');
assert.strictEqual(mergeProgress(devB, devA).states[5], undefined, 'الحالة المحذوفة عادت بالعكس');
const cleared = defaultData(); cleared.meta.clearedAt = 3000; cleared.updatedAt = 3000;
assert.deepStrictEqual({ ...mergeProgress(devA, cleared).states }, {}, 'المسح الكلي لم يثبت');
const reAdded = JSON.parse(JSON.stringify(cleared)); touchState(reAdded, 5, 'weak', 4000); reAdded.updatedAt = 4000;
assert.strictEqual(mergeProgress(devA, reAdded).states[5], 'weak', 'إعادة الإضافة بعد المسح ضاعت');

// إصلاحات التدقيق موجودة
const privacy = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8');
const vercel = fs.readFileSync(path.join(root, 'vercel.json'), 'utf8');
const auditSql = fs.readFileSync(path.join(root, 'supabase-audit-fixes.sql'), 'utf8');
for (const needed of ['سياسة الخصوصية', 'حذف حسابي نهائيًا', 'id="deleteAccountBtn"',
  'rel="canonical" href="https://murafiq-umdat-al-ahkam.vercel.app/"',
  'og:image" content="https://murafiq-umdat-al-ahkam.vercel.app/og-image.png"',
  'maxlength="20000"']) {
  assert(index.includes(needed), `ناقص من الواجهة: ${needed}`);
}
assert(index.includes("location.hostname==='aljalal1.github.io'"), 'سكربت تحويل الرابط القديم مفقود');
assert(!index.includes('https://aljalal1.github.io'), 'بقي رابط GitHub القديم في الصفحة');
assert(privacy.includes('Google') && privacy.includes('حذف حسابك'));
const feedbackEmailSql = fs.readFileSync(path.join(root, 'supabase-feedback-email.sql'), 'utf8');
assert(index.includes('يصل إدارة التطبيق اسمك وإيميل حسابك مع رسالتك حتى تستطيع الرد عليك'));
assert(privacy.includes('واسم حسابك وإيميل حسابك') && privacy.includes('لا تُعرض هذه البيانات للطلاب'));
for (const needed of ['add column if not exists email text','from auth.users u','into new.display_name, new.email','feedback_email_format','revoke all on public.feedback from public, anon','grant select on public.feedback to service_role']) {
  assert(feedbackEmailSql.includes(needed), `ناقص من SQL إيميل الشكاوى: ${needed}`);
}
assert(!/update public\.feedback/i.test(feedbackEmailSql), 'تعبئة رجعية لإيميلات رسائل قديمة');
assert(!/create policy[^;]*on public\.feedback for select/is.test(feedbackEmailSql), 'feedback قابل للقراءة من العميل');
assert(vercel.includes('Content-Security-Policy') && vercel.includes('frame-ancestors'));
assert(auth.includes('delete_my_account') && auth.includes('progress_meta'));
assert(auth.includes('password.length<8'), 'حد كلمة المرور لم يرتفع إلى 8');
for (const needed of ['progress_meta', 'delete_my_account()', 'umdat_guard_visit', 'umdat_guard_feedback',
  'revoke all on public.visits from public, anon', 'auth.uid() = user_id']) {
  assert(auditSql.includes(needed), `ناقص من SQL الإصلاحات: ${needed}`);
}
assert(!fs.existsSync(path.join(root, 'hamawiyya-quiz.html')), 'صفحة الحموية القديمة ما زالت موجودة');
assert(!fs.readdirSync(root).some(f => f.endsWith('.zip')), 'ملف ZIP ما زال موجودًا');
for (const f of ['robots.txt','sitemap.xml']) {
  assert(fs.existsSync(path.join(root, f)), `ملف ناقص: ${f}`);
}
assert(!sw.includes('hadiths.json') && !sw.includes('og-image.png'), 'SW ما زال يخزن مسبقًا ملفات كبيرة');

// SQL: RLS صارمة، بلا قراءة feedback من العميل
for (const needed of ['public.user_progress', 'public.feedback', 'enable row level security',
  'auth.uid() = user_id', "kind in ('اقتراح', 'شكوى', 'ملاحظة')",
  'revoke all on public.feedback from public, anon', 'grant insert on public.feedback to authenticated']) {
  assert(sql.includes(needed), `ناقص من SQL: ${needed}`);
}
assert(!/create policy[^;]*on public\.feedback for select/is.test(sql), 'feedback قابل للقراءة من العميل');

// محاكاة Auth وFeedback دون حسابات حقيقية
function makeElement(id) {
  return {
    id, value: '', textContent: '', hidden: false, disabled: false, style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute() {}, removeAttribute() {}, focus() {}
  };
}
async function simulateAuth() {
  const ids = ['nameGate','authTabLogin','authTabSignup','authNameWrap','authName','authEmail','authPassword',
    'authError','authSuccess','authSubmit','authForgot','authForm','authResetForm','authNewPassword',
    'authResetError','nameGateTitle','userGreeting','accountInfo','syncStatus','accountSyncStatus',
    'syncRetry','accountRetry','logoutBtn','feedbackForm','feedbackKind','feedbackMessage','feedbackStatus','feedbackSubmit'];
  const els = Object.fromEntries(ids.map(id => [id, makeElement(id)]));
  const calls = [];
  const store = new Map();
  const sessionStore = new Map();
  const fakeWindow = {
    location: { hash: '', origin: 'https://murafiq-umdat-al-ahkam.vercel.app', pathname: '/', search: '' },
    addEventListener() {},
    UmdatProgress: {
      getData: () => ({ version: 2, states: { 1: 'done' }, logs: [], deadline: '5 شوال', target: 11, updatedAt: 1 }),
      mergeProgress: (a, b) => b || a,
      applyProgress() {}
    }
  };
  const document = {
    readyState: 'complete',
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById: id => els[id] || makeElement(id),
    querySelector: () => makeElement('tabs'),
    addEventListener() {}
  };
  const fetchMock = async (url, options = {}) => {
    calls.push({ url, options });
    let body = {};
    if (url.includes('/auth/v1/signup')) body = { access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { id: 'u1', email: 'a@b.com', user_metadata: { display_name: 'محمد عبدالله' } } };
    else if (url.includes('/rest/v1/user_progress') && (!options.method || options.method === 'GET')) body = [];
    else if (url.includes('/rest/v1/visits') || url.includes('/rest/v1/feedback') || url.includes('/rest/v1/user_progress')) body = null;
    return { ok: true, status: 200, text: async () => body === null ? '' : JSON.stringify(body) };
  };
  const ctx = {
    window: fakeWindow, document, navigator: { onLine: true }, fetch: fetchMock,
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    sessionStorage: { getItem: k => sessionStore.get(k) || null, setItem: (k, v) => sessionStore.set(k, v), removeItem: k => sessionStore.delete(k) },
    AbortController, URLSearchParams, CustomEvent: class {}, console, setTimeout, clearTimeout, history: { replaceState() {} }
  };
  fakeWindow.localStorage = ctx.localStorage;
  vm.createContext(ctx);
  vm.runInContext(auth, ctx);
  assert(ctx.window.UmdatAuthTest.validName('محمد عبدالله'));
  assert(!ctx.window.UmdatAuthTest.validName('محمد'));
  assert(ctx.window.UmdatAuthTest.friendlyAuthError(new Error('Invalid login credentials')).includes('غير صحيحة'));
  // إنشاء حساب وهمي
  els.authTabSignup.listeners.click();
  els.authName.value = 'محمد عبدالله'; els.authEmail.value = 'a@b.com'; els.authPassword.value = 'secret88';
  await els.authForm.listeners.submit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(els.userGreeting.textContent, 'مرحبًا، محمد عبدالله');
  assert(![...store.values()].join(' ').includes('secret88'), 'كلمة المرور تسربت للتخزين المحلي');
  assert(calls.some(c => c.url.includes('/auth/v1/signup')));
  assert(calls.some(c => c.url.includes('/rest/v1/visits')));
  // مقترح وهمي
  els.feedbackKind.value = 'اقتراح'; els.feedbackMessage.value = 'أضيفوا متنًا جديدًا';
  await els.feedbackForm.listeners.submit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 20));
  const fbCall = calls.find(c => c.url.includes('/rest/v1/feedback'));
  assert(fbCall);
  assert(!JSON.parse(fbCall.options.body).email, 'العميل يرسل إيميلًا بدل فرضه من الخادم');
  assert(els.feedbackStatus.textContent.includes('وصلت رسالتك'));
  // رسالة فارغة تُرفض
  els.feedbackMessage.value = '   ';
  await els.feedbackForm.listeners.submit({ preventDefault() {} });
  assert(els.feedbackStatus.textContent.includes('فارغة'));
}
simulateAuth().then(() => {
  const tasmeeApi = require(path.join(root, 'tasmee.js'));
  assert(tasmeeApi.score('إنما الأعمال بالنيات', 'إنما الأعمال بالنيات').percent === 100);
  assert(tasmeeApi.score('إنما الأعمال بالنيات', 'إنما الأعمال بالنيات زائدة').percent < 100, 'الزيادات لا تخفض الدرجة');
  console.log('كل الاختبارات نجحت');
}).catch(err => { console.error(err); process.exit(1); });
