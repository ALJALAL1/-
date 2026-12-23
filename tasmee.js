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
      percent: target.length ? Math.max(0,Math.round((matched - extra.length) / target.length * 100)) : 0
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
  var sessionFinal = '';     // أطول نص نهائي في جلسة التعرف الحالية
  var suppressResults = false; // تجاهل نتائج جلسة أُوقفت عمدًا (تغيير الحديث)
  var discardOnEnd = false;  // لا تصحيح عند انتهاء جلسة أُلغيت بتغيير الحديث
  var fatalError = false;    // خطأ يمنع إعادة التشغيل التلقائي
  var emptyRestarts = 0;     // جلسات متتالية بلا كلام (لمنع حلقات إعادة التشغيل)
  var restartTimer = null;
  var pendingStart = false;
  var finalText = '';
  var openN = null;          // الحديث المفتوح حاليًا في القائمة
  var speaking = false;
  

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setStatus(msg) { var s = el('ts-status'); if (s) s.textContent = msg || ''; }
  function normalizeDigits(str) {
    return String(str == null ? '' : str)
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
      .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); });
  }
  /* إيقاف صريح للتعرف عند تغيير الحديث/الباب أو مغادرة القسم:
     abort يلغي الجلسة فورًا، ونتائجها المتأخرة تُتجاهل ولا تُصحَّح على الحديث الجديد. */
  function stopRecognition(discard) {
    clearTimeout(restartTimer);
    if (!listening && !recognition) return;
    var wasListening = listening;
    listening = false;
    if (discard) { discardOnEnd = true; suppressResults = true; finalText = ''; sessionFinal = ''; }
    if (recognition && wasListening) {
      try { recognition.abort(); } catch (e) { try { recognition.stop(); } catch (e2) {} }
    }
    var btn = el('ts-mic');
    if (btn && !btn.disabled) btn.textContent = 'ابدأ التسميع';
    setTranscriptEditable(true);
  }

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
        if (!Array.isArray(data) || !data.length || !data[0] || typeof data[0].text !== 'string') throw new Error('bad data');
        hadiths = data;
        loading = false;
        buildChapterFilter();
        buildList();
        setStatus('');
      })
      .catch(function () {
        loading = false;
        var box = el('ts-list-status');
        if (box) {
          box.innerHTML = '<span class="ts-miss">تعذّر تحميل متن الأحاديث. تأكد من اتصالك بالإنترنت ثم حاول مرة أخرى.</span>' +
            '<div class="actions"><button type="button" class="secondary" id="ts-retry-load">إعادة المحاولة</button></div>';
          var retry = el('ts-retry-load');
          if (retry) retry.addEventListener('click', function () { box.textContent = 'جارٍ تحميل المتن…'; ensureLoaded(); });
        }
        setStatus('تعذّر تحميل متن الأحاديث.');
      });
  }

  function stateLabel(n) {
    try {
      var st = (typeof data !== 'undefined' && data && data.states) ? data.states[n] : null;
      return st === 'done' ? 'متقن' : st === 'weak' ? 'يحتاج مراجعة' : 'غير محفوظ';
    } catch (e) { return 'غير محفوظ'; }
  }
  function preview(text) {
    var words = String(text || '').split(/\s+/).slice(0, 7).join(' ');
    return words + '…';
  }
  function buildChapterFilter() {
    var sel = el('ts-chapter-filter');
    if (!sel || !hadiths) return;
    var seen = {};
    hadiths.forEach(function (h) {
      if (seen[h.chapter]) return;
      seen[h.chapter] = true;
      var opt = document.createElement('option');
      opt.value = h.chapter; opt.textContent = h.chapter;
      sel.appendChild(opt);
    });
  }
  function buildList() {
    var list = el('ts-list');
    if (!list || !hadiths) return;
    var q = normalizeWord(normalizeDigits((el('ts-search') || {}).value || ''));
    var qRaw = normalizeDigits(((el('ts-search') || {}).value || '').trim());
    var chapter = (el('ts-chapter-filter') || {}).value || '';
    var parked = el('ts-detail');
    if (parked && parked.parentNode === list) list.parentNode.appendChild(parked);
    list.innerHTML = '';
    var lastChapter = null, shown = 0;
    hadiths.forEach(function (h) {
      if (chapter && h.chapter !== chapter) return;
      if (qRaw && String(h.n) !== qRaw && normalizeWord(h.text).indexOf(q) === -1) return;
      if (h.chapter !== lastChapter) {
        var head = document.createElement('div');
        head.className = 'ts-chapter'; head.textContent = h.chapter;
        list.appendChild(head); lastChapter = h.chapter;
      }
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'ts-item';
      btn.id = 'ts-item-' + h.n;
      btn.setAttribute('aria-expanded', openN === h.n ? 'true' : 'false');
      btn.setAttribute('aria-label', 'الحديث ' + h.n + '، ' + stateLabel(h.n));
      btn.innerHTML = '<span class="ts-num">الحديث ' + h.n + '</span>' +
        '<span class="ts-preview">' + esc(preview(h.text)) + '</span>' +
        '<span class="ts-state">' + esc(stateLabel(h.n)) + '</span>';
      btn.addEventListener('click', function () { toggleHadith(h.n); });
      list.appendChild(btn);
      shown++;
      if (openN === h.n) {
        var detail = el('ts-detail');
        if (detail) list.appendChild(detail);
      }
    });
    var status = el('ts-list-status');
    if (status) status.textContent = shown ? ('يظهر ' + shown + ' حديثًا. اضغط أي حديث لفتح السماع والتسميع تحته.') : 'لا حديث يطابق بحثك. جرّب رقمًا أو كلمة أخرى.';
  }
  function toggleHadith(n) {
    if (openN === n) { closeDetail(); return; }
    selectHadith(n);
  }
  function closeDetail() {
    stopRecognition(true); stopSpeaking();
    openN = null; current = null;
    var detail = el('ts-detail'); if (detail) detail.hidden = true;
    buildList();
  }
  function setMode(mode) {
    var listen = el('ts-listen-panel'), recite = el('ts-recite-panel');
    var bl = el('ts-mode-listen'), br = el('ts-mode-recite');
    if (listen) listen.hidden = mode !== 'listen';
    if (recite) recite.hidden = mode !== 'recite';
    if (bl) bl.setAttribute('aria-pressed', mode === 'listen' ? 'true' : 'false');
    if (br) br.setAttribute('aria-pressed', mode === 'recite' ? 'true' : 'false');
    if (mode !== 'listen') stopSpeaking();
    if (mode !== 'recite') stopRecognition(true);
  }
  function selectHadith(n) {
    if (!hadiths) return;
    stopRecognition(true); stopSpeaking();
    n = Math.max(1, Math.min(hadiths.length, Number(normalizeDigits(n)) || 1));
    openN = n;
    current = hadiths[n - 1];
    hintIndex = 0;
    finalText = '';
    var title = el('ts-title');
    if (title) title.textContent = current.chapter + ' · الحديث ' + current.n + ' من ' + hadiths.length;
    var matn = el('ts-matn');
    if (matn) { matn.textContent = current.text; matn.classList.remove('ts-blur'); matn.style.whiteSpace = ''; }
    var toggle = el('ts-toggle');
    if (toggle) toggle.textContent = 'إخفاء المتن للتسميع غيبًا';
    setTranscript('');
    setTranscriptEditable(true);
    setStatus('');
    var result = el('ts-result'); if (result) result.style.display = 'none';
    var hint = el('ts-hint'); if (hint) hint.textContent = '';
    var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
    var prev = el('ts-prev'), next = el('ts-next');
    if (prev) prev.disabled = n <= 1;
    if (next) next.disabled = n >= hadiths.length;
    var detail = el('ts-detail'); if (detail) detail.hidden = false;
    setMode(null);
    stopSpeaking();
    buildList();
    var item = el('ts-item-' + n);
    if (item && item.scrollIntoView) item.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* التصحيح وعرض النتيجة */
  function correct(spokenText) {
    if (!current) return;
    if (String(spokenText||'').length > 20000) { setStatus('نص التسميع طويل جدًا. قسّمه على أجزاء أصغر ثم صحّح كل جزء.'); return; }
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
    if (sc) sc.textContent = 'الإتقان: ' + r.percent + '٪ (' + r.matched + ' من ' + r.total + ' كلمة' + (r.extra.length ? '، و' + r.extra.length + ' زائدة خفضت الدرجة' : '') + ')';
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
      if (typeof data === 'undefined' || !data || !data.states || Array.isArray(data.states)) throw new Error('no tracker');
      if (window.UmdatProgress && window.UmdatProgress.touchState) window.UmdatProgress.touchState(current.n, state); else data.states[current.n] = state;
      var saved = typeof persist === 'function' ? persist() : true;
      if (saved === false) {
        if (confirm) confirm.textContent = 'سُجّل مؤقتًا لكن تعذّر الحفظ على هذا الجهاز. نزّل نسخة احتياطية من السجل والإعدادات.';
        return;
      }
      /* شبكة الأحاديث تُبنى عند فتح تبويبها، فلا حاجة لإعادة بنائها هنا وفقدان التركيز */
      if (confirm) {
        var what = 'الحديث ' + current.n;
        confirm.textContent = state === 'done'
          ? 'سُجّل ' + what + ' متقنًا.'
          : 'سُجّل ' + what + ' «يحتاج مراجعة».';
      }
    } catch (e) {
      if (confirm) confirm.textContent = 'تعذّر التسجيل في المُتتبِّع، سجّله يدويًا من تبويب الأحاديث.';
    }
  }

  /* الميكروفون */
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
  function micButton() { return el('ts-mic'); }
  function resetMicUI() {
    var btn = micButton();
    if (btn && !btn.disabled) btn.textContent = 'ابدأ التسميع';
    setTranscriptEditable(true);
  }
  function startListening() {
    var btn = micButton();
    if (!recognition || !btn) return;
    stopSpeaking();
    finalText = ''; sessionFinal = '';
    suppressResults = false; discardOnEnd = false; fatalError = false; emptyRestarts = 0;
    setTranscript('');
    setTranscriptEditable(false);
    var result = el('ts-result'); if (result) result.style.display = 'none';
    var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
    listening = true;
    btn.textContent = 'أوقف وصحّح';
    setStatus('أستمع إليك… سمّع الحديث غيبًا، ثم اضغط «أوقف وصحّح». بعدها تقدر تعدّل النص الظاهر.');
    try { recognition.start(); }
    catch (e) {
      // جلسة سابقة لم تنتهِ بعد: ابدأ عند انتهائها بدل الدخول في حلقة محاولات
      pendingStart = true;
    }
  }
  function stopListeningAndCorrect() {
    listening = false;
    var btn = micButton();
    if (btn) btn.textContent = 'ابدأ التسميع';
    try { recognition.stop(); }
    catch (e) {
      setTranscriptEditable(true);
      if (finalText.trim()) correct(finalText);
    }
  }
  function setupMic() {
    var btn = el('ts-mic');
    if (!btn) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      btn.disabled = true;
      btn.textContent = 'الميكروفون غير مدعوم في هذا المتصفح';
      setStatus('متصفحك لا يدعم التعرّف على الصوت. جرّب كروم، أو اكتب تسميعك في صندوق النص واضغط «صحّح النص».');
      return;
    }
    recognition = new SR();
    recognition.lang = 'ar-SA';
    // جلسات قصيرة متتابعة بدل continuous: كروم أندرويد يكرّر النتائج النهائية
    // تراكميًا في الوضع المستمر فيتضاعف النص. كل جلسة تنتهي عند سكوت قصير
    // ثم تُعاد تلقائيًا ما دام المستخدم يسمّع، وبحد أقصى للجلسات الفارغة.
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = function (e) {
      if (suppressResults) return;
      var interim = '';
      for (var i = 0; i < e.results.length; i++) {
        var t = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          if (t.trim().length > sessionFinal.trim().length) sessionFinal = t;
        } else interim = t;
      }
      if ((sessionFinal || interim).trim()) emptyRestarts = 0;
      setTranscript(mergeChunk(finalText, sessionFinal || interim));
    };
    recognition.onerror = function (e) {
      var err = e && e.error;
      if (err === 'aborted') return; // إيقاف مقصود منا (تغيير الحديث مثلًا)
      if (err === 'no-speech') {
        // لا نوقف فورًا، لكن onend يعدّ الجلسات الفارغة ويوقف بعد حدّ حتى لا ندور
        if (listening) setStatus('لم أسمع شيئًا بعد، تابع التسميع…');
        return;
      }
      // كل خطأ آخر قاتل لهذه الجلسة: لا إعادة تشغيل تلقائية، والمستخدم يعيد المحاولة بالزر
      fatalError = true;
      listening = false;
      clearTimeout(restartTimer);
      resetMicUI();
      var messages = {
        'not-allowed': 'لم يُسمح باستخدام الميكروفون. فعّل الإذن من إعدادات المتصفح ثم اضغط «ابدأ التسميع» مرة أخرى.',
        'service-not-allowed': 'خدمة التعرّف على الصوت غير مسموحة في هذا المتصفح. جرّب كروم، أو اكتب تسميعك في صندوق النص.',
        'audio-capture': 'تعذّر الوصول إلى الميكروفون. تأكد أنه يعمل وغير مستخدم في تطبيق آخر، ثم حاول مرة أخرى.',
        'network': 'انقطع الاتصال بخدمة التعرّف على الصوت. تأكد من الإنترنت ثم اضغط «ابدأ التسميع» مرة أخرى، أو اكتب تسميعك في صندوق النص.',
        'language-not-supported': 'التعرّف على العربية غير مدعوم في هذا المتصفح. جرّب كروم، أو اكتب تسميعك في صندوق النص.'
      };
      setStatus(messages[err] || 'حدث خطأ في التعرّف على الصوت. اضغط «ابدأ التسميع» للمحاولة مرة أخرى، أو اكتب تسميعك في صندوق النص.');
    };
    recognition.onend = function () {
      if (pendingStart) {
        pendingStart = false;
        discardOnEnd = false; suppressResults = false;
        if (listening) { try { recognition.start(); } catch (e) { listening = false; resetMicUI(); } }
        return;
      }
      if (discardOnEnd) {
        discardOnEnd = false; suppressResults = false;
        sessionFinal = '';
        resetMicUI();
        return;
      }
      if (sessionFinal.trim()) { finalText = mergeChunk(finalText, sessionFinal); emptyRestarts = 0; }
      else if (listening) emptyRestarts++;
      sessionFinal = '';
      setTranscript(finalText.trim());
      if (listening && !fatalError) {
        if (emptyRestarts >= 5) {
          listening = false;
          resetMicUI();
          setStatus('توقّف الاستماع لأني لم أسمع كلامًا منذ مدة. اضغط «ابدأ التسميع» عندما تكون جاهزًا.');
          if (finalText.trim()) correct(finalText);
          return;
        }
        // إعادة تشغيل بعد سكوت قصير، بتأخير صغير حتى لا تتحول لأي حلقة سريعة
        clearTimeout(restartTimer);
        restartTimer = setTimeout(function () {
          if (!listening || fatalError) return;
          try { recognition.start(); }
          catch (e) {
            listening = false;
            resetMicUI();
            setStatus('توقّف التعرّف على الصوت. اضغط «ابدأ التسميع» للمحاولة مرة أخرى.');
          }
        }, 300);
        return;
      }
      resetMicUI();
      if (!fatalError && finalText.trim()) correct(finalText);
    };
    btn.addEventListener('click', function () {
      if (!current) { ensureLoaded(); return; }
      if (listening) stopListeningAndCorrect();
      else startListening();
    });
  }

  /* سماع الحديث بصوت قارئ بشري، لا قراءة آلية ولا يوتيوب.
     المقاطع تأتي من audio-segments.json: لكل حديث {url,start,end} بالثواني
     داخل ملف التسجيل الكامل المأذون باستخدامه. الملف فارغ عمدًا حتى يصل
     إذن مكتوب من الجهة المالكة لحقوق التسجيل (انظر AUDIO-PERMISSION.md)؛
     قبل ذلك يعرض التطبيق رابط المصدر الرسمي ولا يشغّل صوتًا منسوخًا. */
  var audioSegments = null, audioSegmentsLoading = null, audioEndAt = null;
  function loadAudioSegments() {
    if (audioSegments) return Promise.resolve(audioSegments);
    if (audioSegmentsLoading) return audioSegmentsLoading;
    audioSegmentsLoading = fetch('audio-segments.json', { cache: 'no-cache' })
      .then(function (res) { if (!res.ok) throw new Error('segments'); return res.json(); })
      .then(function (data) { audioSegments = (data && data.segments) || {}; return audioSegments; })
      .catch(function () { audioSegments = {}; return audioSegments; });
    return audioSegmentsLoading;
  }
  function stopSpeaking() {
    speaking = false; audioEndAt = null;
    var audio = el('ts-audio');
    if (audio) { try { audio.pause(); } catch (e) {} }
    var btn = el('ts-listen-play');
    if (btn) btn.textContent = 'تشغيل سماع الحديث';
  }
  function playCurrentSegment() {
    var status = el('ts-listen-status');
    if (!current) return;
    if (speaking) { stopSpeaking(); if (status) status.textContent = 'أُوقف السماع.'; return; }
    stopRecognition(true);
    var n = current.n;
    if (status) status.textContent = 'جارٍ تجهيز سماع الحديث ' + n + '…';
    loadAudioSegments().then(function (segments) {
      if (!current || current.n !== n) return;
      var seg = segments[String(n)];
      var audio = el('ts-audio');
      if (!seg || !seg.url || !audio) {
        if (status) status.textContent = 'مقطع هذا الحديث بصوت القارئ البشري لم يُفعَّل بعد؛ بانتظار إذن الجهة المالكة للتسجيل. اسمع الآن من رابط المصدر الرسمي أعلاه.';
        return;
      }
      var rate = Number((el('ts-listen-rate') || {}).value) || 1;
      audioEndAt = (typeof seg.end === 'number' && seg.end > (seg.start || 0)) ? seg.end : null;
      if (audio.getAttribute('src') !== seg.url) audio.setAttribute('src', seg.url);
      audio.playbackRate = Math.max(0.5, Math.min(1.5, rate));
      var begin = function () {
        var startAt = seg.start || 0, played = false;
        var doPlay = function () {
          if (played) return; played = true;
          audio.play().then(function () {
          speaking = true;
          var btn = el('ts-listen-play');
          if (btn) btn.textContent = 'إيقاف السماع';
          if (status) status.textContent = 'جارٍ سماع الحديث ' + n + ' بصوت القارئ…';
          }).catch(function () {
            speaking = false;
            if (status) status.textContent = 'تعذّر تشغيل مقطع الحديث. تحقق من الاتصال وحاول مرة أخرى.';
          });
        };
        if (startAt > 0 && Math.abs(audio.currentTime - startAt) > 0.25) {
          audio.addEventListener('seeked', doPlay, { once: true });
          setTimeout(doPlay, 1500);
          try { audio.currentTime = startAt; } catch (e) { doPlay(); }
        } else doPlay();
      };
      if (audio.readyState >= 1) begin();
      else {
        audio.addEventListener('canplay', begin, { once: true });
        audio.load();
      }
    });
  }
  function setupListen() {
    var play = el('ts-listen-play'), stop = el('ts-listen-stop'), audio = el('ts-audio');
    if (play) play.addEventListener('click', playCurrentSegment);
    if (stop) stop.addEventListener('click', function () { stopSpeaking(); var st = el('ts-listen-status'); if (st) st.textContent = 'أُوقف السماع.'; });
    if (audio) {
      audio.addEventListener('timeupdate', function () {
        if (audioEndAt !== null && audio.currentTime >= audioEndAt) {
          stopSpeaking();
          var st = el('ts-listen-status');
          if (st && current) st.textContent = 'انتهى سماع الحديث ' + current.n + '.';
        }
      });
      audio.addEventListener('ended', function () { stopSpeaking(); });
      audio.addEventListener('error', function () {
        if (!speaking) return;
        stopSpeaking();
        var st = el('ts-listen-status');
        if (st) st.textContent = 'تعذّر تحميل مقطع الحديث من مصدره.';
      });
    }
    var bl = el('ts-mode-listen'), br = el('ts-mode-recite');
    if (bl) bl.addEventListener('click', function () { setMode('listen'); });
    if (br) br.addEventListener('click', function () { setMode('recite'); });
  }

  function init() {
    // تحميل الأحاديث عند أول فتح لقسم التسميع، دون المساس بسلوك التنقّل القائم
    if (typeof window.showPage === 'function') {
      var originalShowPage = window.showPage;
      window.showPage = function (id, btn) {
        if (id !== 'tasmee') { stopRecognition(true); stopSpeaking(); }
        originalShowPage(id, btn);
        if (id === 'tasmee') ensureLoaded();
      };
    }
    var search = el('ts-search');
    if (search) search.addEventListener('input', function () { if (hadiths) buildList(); });
    var chapterFilter = el('ts-chapter-filter');
    if (chapterFilter) chapterFilter.addEventListener('change', function () { if (hadiths) buildList(); });
    var prev = el('ts-prev');
    if (prev) prev.addEventListener('click', function () { if (current) selectHadith(current.n - 1); });
    var next = el('ts-next');
    if (next) next.addEventListener('click', function () { if (current) selectHadith(current.n + 1); });
    var toggle = el('ts-toggle');
    if (toggle) toggle.addEventListener('click', function () {
      var matn = el('ts-matn');
      if (!matn) return;
      var hidden = matn.classList.toggle('ts-blur');
      toggle.textContent = hidden ? 'إظهار المتن' : 'إخفاء المتن للتسميع غيبًا';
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
