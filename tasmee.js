/* قسم التسميع — مرافق عمدة الأحكام
   تسميع المتن غيبًا بالميكروفون أو الكتابة، وتصحيح كلمةً كلمة مقابل النص المشكّل.
   ملف مستقل: لا يعدّل أي سلوك قائم في الموقع، وكل ربطه بالمُتتبِّع محروس بفحوص typeof. */
(function () {
  'use strict';

  /* ---------- دوال نقية (قابلة للاختبار في Node) ---------- */

  // تطبيع كلمة عربية للمقارنة: حذف التشكيل والتطويل والترقيم وتوحيد الحروف المتشابهة
  function normalizeWord(w) {
    return String(w == null ? '' : w)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // التشكيل والألف الخنجرية والتطويل
      .replace(/[إأآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^\u0621-\u064A0-9]/g, ''); // حذف الترقيم وكل ما ليس حرفًا عربيًا أو رقمًا
  }

  // تقطيع النص إلى كلمات مع الاحتفاظ بصورتها الأصلية (المشكّلة) للعرض
  function tokenize(text) {
    return String(text == null ? '' : text)
      .split(/\s+/)
      .map(function (raw) { return { raw: raw, norm: normalizeWord(raw) }; })
      .filter(function (t) { return t.norm.length > 0; });
  }

  // محاذاة التسميع مع المتن بأطول تتابع مشترك (LCS)
  // النتيجة عمليات مرتبة: match (صحيحة) / miss (ناقصة أو مخطئة من المتن) / extra (زائدة من التسميع)
  function align(target, spoken) {
    var n = target.length, m = spoken.length, i, j;
    var dp = [];
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); }
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        dp[i][j] = target[i].norm === spoken[j].norm
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    var ops = [];
    i = 0; j = 0;
    while (i < n && j < m) {
      if (target[i].norm === spoken[j].norm) {
        ops.push({ type: 'match', target: target[i], spoken: spoken[j], ti: i });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'miss', target: target[i], ti: i });
        i++;
      } else {
        ops.push({ type: 'extra', spoken: spoken[j] });
        j++;
      }
    }
    while (i < n) { ops.push({ type: 'miss', target: target[i], ti: i }); i++; }
    while (j < m) { ops.push({ type: 'extra', spoken: spoken[j] }); j++; }
    return ops;
  }

  // تصحيح تسميع كامل مقابل نص المتن
  function score(targetText, spokenText) {
    var target = tokenize(targetText);
    var spoken = tokenize(spokenText);
    var ops = align(target, spoken);
    var matched = 0, missed = [], extra = [], firstMiss = -1;
    ops.forEach(function (op) {
      if (op.type === 'match') matched++;
      else if (op.type === 'miss') { missed.push(op.target.raw); if (firstMiss < 0) firstMiss = op.ti; }
      else extra.push(op.spoken.raw);
    });
    return {
      ops: ops,
      matched: matched,
      total: target.length,
      missed: missed,
      extra: extra,
      firstMiss: firstMiss,
      percent: target.length ? Math.round(matched / target.length * 100) : 0
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { normalizeWord: normalizeWord, tokenize: tokenize, align: align, score: score };
  }

  /* ---------- واجهة المتصفح ---------- */
  if (typeof document === 'undefined') return;

  var hadiths = null;        // بيانات الأحاديث بعد تحميلها
  var loading = false;
  var current = null;        // الحديث الحالي {n, chapter, text}
  var hintIndex = 0;         // موضع تلميح الكلمة التالية
  var recognition = null;
  var listening = false;     // المستخدم يريد الاستماع (لإعادة التشغيل التلقائي)
  var finalText = '';

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setStatus(msg) { var s = el('ts-status'); if (s) s.textContent = msg || ''; }

  /* صندوق نص التسميع: يظهر فيه كلام الميكروفون، وهو قابل للتعديل يدويًا
     (حذف كلمة أو إضافة كلمة) قبل إعادة التصحيح والتسجيل. */
  function setTranscript(text) {
    var tr = el('ts-transcript');
    if (tr) tr.value = text || '';
  }
  function getTranscript() {
    var tr = el('ts-transcript');
    return tr ? tr.value : '';
  }
  function setTranscriptEditable(editable) {
    var tr = el('ts-transcript');
    if (tr) tr.readOnly = !editable;
  }

  /* تحميل الأحاديث عند أول فتح لقسم التسميع فقط */
  function ensureLoaded() {
    if (hadiths || loading) return;
    loading = true;
    setStatus('جارٍ تحميل متن الأحاديث…');
    fetch('hadiths.json')
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        hadiths = data;
        loading = false;
        buildSelector();
        selectHadith(1);
        setStatus('');
      })
      .catch(function () {
        loading = false;
        var box = el('ts-matn');
        if (box) box.innerHTML = '<span class="ts-miss">تعذّر تحميل متن الأحاديث. تأكد من اتصالك بالإنترنت ثم أعد فتح قسم التسميع.</span>';
        setStatus('');
      });
  }

  function buildSelector() {
    var sel = el('ts-select');
    if (!sel) return;
    sel.innerHTML = '';
    var group = null, lastChapter = null;
    hadiths.forEach(function (h) {
      if (h.chapter !== lastChapter) {
        group = document.createElement('optgroup');
        group.label = h.chapter;
        sel.appendChild(group);
        lastChapter = h.chapter;
      }
      var opt = document.createElement('option');
      opt.value = h.n;
      opt.textContent = 'الحديث ' + h.n;
      group.appendChild(opt);
    });
  }

  function selectHadith(n) {
    if (!hadiths) return;
    n = Math.max(1, Math.min(hadiths.length, Number(n) || 1));
    current = hadiths[n - 1];
    hintIndex = 0;
    finalText = '';
    var sel = el('ts-select'); if (sel) sel.value = String(n);
    var jump = el('ts-jump'); if (jump) jump.value = n;
    var title = el('ts-title');
    if (title) title.textContent = current.chapter + ' · الحديث ' + current.n + ' من ' + hadiths.length;
    var matn = el('ts-matn');
    if (matn) { matn.textContent = current.text; matn.classList.remove('ts-blur'); }
    var toggle = el('ts-toggle');
    if (toggle) toggle.textContent = '🙈 إخفاء المتن للتسميع غيبًا';
    setTranscript('');
    setTranscriptEditable(true);
    setStatus('');
    var result = el('ts-result'); if (result) result.style.display = 'none';
    var hint = el('ts-hint'); if (hint) hint.textContent = '';
    var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
    var prev = el('ts-prev'), next = el('ts-next');
    if (prev) prev.disabled = n <= 1;
    if (next) next.disabled = n >= hadiths.length;
  }

  /* التصحيح وعرض النتيجة */
  function correct(spokenText) {
    if (!current) return;
    if (!tokenize(spokenText).length) {
      setStatus('لم يصلني تسميع بعد. سمّع بالميكروفون أو اكتب ما حفظته في صندوق النص ثم اضغط «صحّح النص».');
      return;
    }
    setStatus('تقدر تعدّل نص تسميعك في الصندوق أعلاه: احذف كلمة أو أضف كلمة، ثم اضغط «صحّح النص» وسجّل النتيجة.');
    var r = score(current.text, spokenText);
    hintIndex = r.firstMiss >= 0 ? r.firstMiss : tokenize(current.text).length;
    var html = r.ops.map(function (op) {
      if (op.type === 'match') return '<span class="ts-ok">' + esc(op.target.raw) + '</span>';
      if (op.type === 'miss') return '<span class="ts-miss">' + esc(op.target.raw) + '</span>';
      return '<span class="ts-extra" title="كلمة زائدة">' + esc(op.spoken.raw) + '</span>';
    }).join(' ');
    var box = el('ts-corrected'); if (box) box.innerHTML = html;
    var sc = el('ts-score');
    if (sc) sc.textContent = 'الإتقان: ' + r.percent + '٪ (' + r.matched + ' من ' + r.total + ' كلمة)';
    var missed = el('ts-missed');
    if (missed) {
      missed.textContent = r.missed.length
        ? 'كلمات ناقصة أو مخطئة: ' + r.missed.join('، ')
        : 'ما شاء الله، لا كلمات ناقصة.';
      if (r.extra.length) missed.textContent += ' · كلمات زائدة: ' + r.extra.join('، ');
    }
    var result = el('ts-result'); if (result) result.style.display = 'block';
    var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
  }

  /* تسجيل النتيجة في مُتتبِّع الحفظ (محروس حتى لا يكسر شيئًا إن تغيّر الموقع) */
  function mark(state) {
    if (!current) return;
    var confirm = el('ts-confirm');
    try {
      if (typeof data === 'undefined' || !data || !Array.isArray(data.states)) throw new Error('no tracker');
      var cycleEl = el('cycle');
      var cycle = Math.max(1, Math.min(3, Number(cycleEl && cycleEl.value) || 1));
      data.states[cycle - 1][current.n] = state;
      if (typeof persist === 'function') persist();
      if (typeof renderHadiths === 'function') renderHadiths();
      var names = ['الأولى', 'الثانية', 'الثالثة'];
      if (confirm) {
        confirm.textContent = state === 'done'
          ? '✓ سُجّل الحديث ' + current.n + ' متقنًا في الدورة ' + names[cycle - 1] + '.'
          : '✓ سُجّل الحديث ' + current.n + ' «يحتاج مراجعة» في الدورة ' + names[cycle - 1] + '.';
      }
    } catch (e) {
      if (confirm) confirm.textContent = 'تعذّر التسجيل في المُتتبِّع، سجّله يدويًا من تبويب الأحاديث.';
    }
  }

  /* الميكروفون */
  function setupMic() {
    var btn = el('ts-mic');
    if (!btn) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      btn.disabled = true;
      btn.textContent = '🎙 الميكروفون غير مدعوم في هذا المتصفح';
      setStatus('متصفحك لا يدعم التعرّف على الصوت. جرّب كروم، أو اكتب تسميعك في صندوق النص واضغط «صحّح النص».');
      return;
    }
    recognition = new SR();
    recognition.lang = 'ar-SA';
    // جلسات قصيرة متتابعة بدل continuous: كروم أندرويد يكرّر النتائج النهائية
    // تراكميًا في الوضع المستمر فيتضاعف النص. كل جلسة تنتهي عند سكوت قصير
    // ثم تُعاد تلقائيًا ما دام المستخدم يسمّع.
    recognition.continuous = false;
    recognition.interimResults = true;
    var sessionFinal = ''; // أطول نص نهائي في الجلسة الحالية (يُستبدل لا يُضاف)
    function mergeChunk(base, chunk) {
      // دمج مقطع جديد مع حذف التداخل إن أعاد المتصفح آخر كلمات سُمعت
      var a = base.trim().split(/\s+/).filter(Boolean);
      var b = chunk.trim().split(/\s+/).filter(Boolean);
      if (!b.length) return base;
      if (!a.length) return b.join(' ');
      var max = Math.min(a.length, b.length);
      for (var k = max; k > 0; k--) {
        if (a.slice(a.length - k).join(' ') === b.slice(0, k).join(' ')) {
          return a.concat(b.slice(k)).join(' ');
        }
      }
      return a.concat(b).join(' ');
    }
    recognition.onresult = function (e) {
      var interim = '';
      for (var i = 0; i < e.results.length; i++) {
        var t = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          if (t.trim().length > sessionFinal.trim().length) sessionFinal = t;
        } else interim = t;
      }
      setTranscript(mergeChunk(finalText, sessionFinal || interim));
    };
    recognition.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        listening = false;
        setTranscriptEditable(true);
        btn.textContent = '🎙 ابدأ التسميع';
        setStatus('لم يُسمح باستخدام الميكروفون. فعّل الإذن من إعدادات المتصفح ثم حاول مرة أخرى.');
      } else if (e.error === 'no-speech') {
        setStatus('لم أسمع شيئًا بعد، تابع التسميع…');
      }
    };
    recognition.onend = function () {
      if (sessionFinal.trim()) finalText = mergeChunk(finalText, sessionFinal);
      sessionFinal = '';
      setTranscript(finalText.trim());
      if (listening) { // إعادة تشغيل تلقائية بعد توقف المتصفح عند السكوت
        try { recognition.start(); } catch (e) { setTimeout(function () { if (listening) { try { recognition.start(); } catch (e2) {} } }, 300); }
        return;
      }
      setTranscriptEditable(true);
      btn.textContent = '🎙 ابدأ التسميع';
      if (finalText.trim()) correct(finalText);
    };
    btn.addEventListener('click', function () {
      if (!current) { ensureLoaded(); return; }
      if (listening) {
        listening = false;
        try { recognition.stop(); } catch (e) {
          setTranscriptEditable(true);
          if (finalText.trim()) correct(finalText);
        }
        btn.textContent = '🎙 ابدأ التسميع';
      } else {
        var listenBox = el('ts-listen-box');
        if (listenBox && listenBox.style.display !== 'none') {
          listenBox.innerHTML = ''; listenBox.style.display = 'none';
          var listenBtn = el('ts-listen-btn');
          if (listenBtn) listenBtn.textContent = '🎧 استمع للمتن بصوت بشري (مجلس سماع الشيخ القاسم)';
        }
            finalText = ''; sessionFinal = '';
        setTranscript('');
        setTranscriptEditable(false);
        var result = el('ts-result'); if (result) result.style.display = 'none';
        var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
        listening = true;
        btn.textContent = '⏹ أوقف وصحّح';
        setStatus('أستمع إليك… سمّع الحديث غيبًا، ثم اضغط «أوقف وصحّح». بعدها تقدر تعدّل النص الظاهر.');
        try { recognition.start(); } catch (e) { /* يعمل أصلًا */ }
      }
    });
  }

  /* سماع المتن بصوت بشري: مجلس سماع الشيخ د. عبد المحسن القاسم
     قراءة بشرية للكتاب كاملًا داخل الموقع، غير مقسمة حديثًا حديثًا */
  function setupListen() {
    var mic = el('ts-mic');
    if (!mic || el('ts-listen')) return;
    var wrap = document.createElement('div');
    wrap.id = 'ts-listen';
    wrap.innerHTML =
      '<button class="secondary" id="ts-listen-btn" style="width:100%;margin-top:12px;font-size:16px;padding:15px">🎧 استمع للمتن بصوت بشري (مجلس سماع الشيخ القاسم)</button>' +
      '<div id="ts-listen-box" style="display:none;margin-top:12px"></div>' +
      '<p class="note">قراءة بشرية لعمدة الأحكام كاملة من داخل الموقع. التسجيل غير مقسّم حديثًا حديثًا، وقد تختلف بعض الروايات فيه عن المتن المشكّل أعلاه.</p>';
    mic.parentNode.insertBefore(wrap, mic);
    el('ts-listen-btn').addEventListener('click', function () {
      var box = el('ts-listen-box');
      var btn = el('ts-listen-btn');
      if (box.style.display === 'none') {
        box.innerHTML = '<iframe id="ts-listen-frame" src="https://www.youtube-nocookie.com/embed/mWE2ryh6Ktg?rel=0" title="مجلس سماع العمدة في الأحكام — الشيخ د. عبد المحسن القاسم" loading="lazy" allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen style="width:100%;aspect-ratio:16/9;border:0;border-radius:14px"></iframe>';
        box.style.display = '';
        btn.textContent = '⏹ إخفاء مشغّل السماع';
      } else {
        box.innerHTML = '';
        box.style.display = 'none';
        btn.textContent = '🎧 استمع للمتن بصوت بشري (مجلس سماع الشيخ القاسم)';
      }
    });
  }

  function init() {
    // تحميل الأحاديث عند أول فتح لقسم التسميع، دون المساس بسلوك التنقّل القائم
    if (typeof window.showPage === 'function') {
      var originalShowPage = window.showPage;
      window.showPage = function (id, btn) {
        originalShowPage(id, btn);
        if (id === 'tasmee') ensureLoaded();
      };
    }
    var sel = el('ts-select');
    if (sel) sel.addEventListener('change', function () { selectHadith(sel.value); });
    var go = el('ts-go');
    if (go) go.addEventListener('click', function () { selectHadith(el('ts-jump').value); });
    var jump = el('ts-jump');
    if (jump) jump.addEventListener('keydown', function (e) { if (e.key === 'Enter') selectHadith(jump.value); });
    var prev = el('ts-prev');
    if (prev) prev.addEventListener('click', function () { if (current) selectHadith(current.n - 1); });
    var next = el('ts-next');
    if (next) next.addEventListener('click', function () { if (current) selectHadith(current.n + 1); });
    var toggle = el('ts-toggle');
    if (toggle) toggle.addEventListener('click', function () {
      var matn = el('ts-matn');
      if (!matn) return;
      var hidden = matn.classList.toggle('ts-blur');
      toggle.textContent = hidden ? '👁 إظهار المتن' : '🙈 إخفاء المتن للتسميع غيبًا';
    });
    var check = el('ts-check');
    if (check) check.addEventListener('click', function () {
      finalText = getTranscript().trim();
      correct(finalText);
    });
    var clear = el('ts-clear');
    if (clear) clear.addEventListener('click', function () {
      if (listening) return;
      finalText = '';
      setTranscript('');
      var result = el('ts-result'); if (result) result.style.display = 'none';
      var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
      setStatus('');
    });
    var transcript = el('ts-transcript');
    if (transcript) transcript.addEventListener('input', function () {
      if (listening) return;
      // أي تعديل يدوي يلغي نتيجة التصحيح السابقة حتى يعيد المستخدم التصحيح
      var result = el('ts-result');
      if (result && result.style.display !== 'none') {
        result.style.display = 'none';
        var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
        setStatus('عدّلت النص. اضغط «صحّح النص» لعرض النتيجة الجديدة، ثم سجّلها منجزًا متقنًا أو يحتاج مراجعة.');
      }
    });
    var hintBtn = el('ts-hint-btn');
    if (hintBtn) hintBtn.addEventListener('click', function () {
      if (!current) return;
      var words = tokenize(current.text);
      var hint = el('ts-hint');
      if (!hint) return;
      if (hintIndex >= words.length) { hint.textContent = 'وصلت إلى نهاية الحديث.'; return; }
      hint.textContent = 'الكلمة التالية: ' + words[hintIndex].raw;
      hintIndex++;
    });
    var done = el('ts-mark-done');
    if (done) done.addEventListener('click', function () { mark('done'); });
    var weak = el('ts-mark-weak');
    if (weak) weak.addEventListener('click', function () { mark('weak'); });
    setupListen();
    setupMic();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
