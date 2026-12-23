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
  var pendingStart = false;  // بدء جلسة جديدة بعد انتهاء جلسة ملغاة (تسميع باب)
  var finalText = '';
  var chapterMode = null;    // تسميع باب كامل {from, to, name} أو null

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
        buildSelector();
        buildChapterSelector();
        selectHadith(1);
        setStatus('');
      })
      .catch(function () {
        loading = false;
        var box = el('ts-matn');
        if (box) {
          box.innerHTML = '<span class="ts-miss">تعذّر تحميل متن الأحاديث. تأكد من اتصالك بالإنترنت ثم حاول مرة أخرى.</span>' +
            '<div class="actions"><button type="button" class="secondary" id="ts-retry-load">إعادة المحاولة</button></div>';
          var retry = el('ts-retry-load');
          if (retry) retry.addEventListener('click', function () { box.textContent = 'جارٍ تحميل المتن…'; ensureLoaded(); });
        }
        setStatus('تعذّر تحميل متن الأحاديث.');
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
    stopRecognition(true);
    n = Math.max(1, Math.min(hadiths.length, Number(normalizeDigits(n)) || 1));
    chapterMode = null;
    current = hadiths[n - 1];
    hintIndex = 0;
    finalText = '';
    var sel = el('ts-select'); if (sel) sel.value = String(n);
    var jump = el('ts-jump'); if (jump) jump.value = n;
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
    if (typeof closeListen === 'function') closeListen();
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
      var markFrom = chapterMode ? chapterMode.from : current.n;
      var markTo = chapterMode ? chapterMode.to : current.n;
      for (var mi = markFrom; mi <= markTo; mi++) { if (window.UmdatProgress && window.UmdatProgress.touchState) window.UmdatProgress.touchState(mi, state); else data.states[mi] = state; }
      var saved = typeof persist === 'function' ? persist() : true;
      if (saved === false) {
        if (confirm) confirm.textContent = 'سُجّل مؤقتًا لكن تعذّر الحفظ على هذا الجهاز. نزّل نسخة احتياطية من السجل والإعدادات.';
        return;
      }
      /* شبكة الأحاديث تُبنى عند فتح تبويبها، فلا حاجة لإعادة بنائها هنا وفقدان التركيز */
      if (confirm) {
        var what = chapterMode ? ('الباب كاملًا (الأحاديث ' + chapterMode.from + '–' + chapterMode.to + ')') : ('الحديث ' + current.n);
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
    closeListen();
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

  /* سماع الباب بصوت بشري: مجلس سماع الشيخ د. عبد المحسن القاسم
     توقيتات الأبواب الثمانين مستخرجة من التسجيل نفسه بمطابقة التفريغ مع المتن
     كل عنصر: [أول حديث، آخر حديث، بداية الباب بالثواني، نهايته] */
  var CHAPTERS = [[1,10,231,392],[11,16,392,478],[17,20,478,538],[21,22,538,553],[23,28,553,616],[29,36,616,729],[37,39,729,776],[40,44,776,835],[45,54,835,1014],[55,60,1014,1108],[61,64,1108,1149],[65,67,1149,1188],[68,71,1188,1252],[72,78,1252,1331],[79,92,1331,1515],[93,93,1515,1540],[94,99,1540,1600],[100,100,1600,1622],[101,102,1622,1682],[103,106,1682,1728],[107,115,1728,1807],[116,120,1807,1892],[121,123,1892,1918],[124,127,1918,2018],[128,128,2018,2030],[129,129,2030,2041],[130,137,2041,2122],[138,142,2122,2221],[143,146,2221,2296],[147,148,2296,2361],[149,151,2361,2445],[152,165,2445,2581],[166,171,2581,2681],[172,173,2681,2706],[174,180,2706,2789],[181,191,2789,2916],[192,199,2916,3012],[200,202,3012,3061],[203,206,3061,3129],[207,208,3129,3152],[209,212,3152,3204],[213,213,3204,3228],[214,215,3228,3318],[216,216,3318,3330],[217,224,3330,3405],[225,228,3405,3512],[229,233,3512,3552],[234,234,3552,3594],[235,245,3594,3735],[246,247,3735,3786],[248,249,3786,3809],[250,259,3809,3911],[260,264,3911,3958],[265,265,3958,3971],[266,268,3971,4040],[269,273,4040,4101],[274,286,4101,4273],[287,287,4273,4300],[288,290,4300,4370],[291,294,4370,4416],[295,307,4416,4607],[308,310,4607,4654],[311,312,4654,4735],[313,316,4735,4849],[317,324,4849,5009],[325,330,5009,5122],[331,340,5122,5362],[341,345,5362,5516],[346,348,5516,5558],[349,350,5558,5581],[351,357,5581,5697],[358,362,5697,5737],[363,368,5737,5820],[369,378,5820,5956],[379,382,5956,6109],[383,383,6109,6117],[384,386,6117,6157],[387,392,6157,6232],[393,411,6232,6443],[412,414,6443,6481]];
  function currentChapter() {
    if (!current) return null;
    for (var i = 0; i < CHAPTERS.length; i++) {
      if (current.n >= CHAPTERS[i][0] && current.n <= CHAPTERS[i][1]) return CHAPTERS[i];
    }
    return null;
  }
  function listenLabel() {
    var ch = currentChapter();
    var name = current ? current.chapter : '';
    return ch ? 'استمع ل' + name + ' (الأحاديث ' + ch[0] + '–' + ch[1] + ')' : 'استمع للمتن بصوت بشري';
  }
  function closeListen() {
    var box = el('ts-listen-box');
    if (box) { box.innerHTML = ''; box.style.display = 'none'; }
    var btn = el('ts-listen-btn');
    if (btn) btn.textContent = listenLabel();
  }
  function setupListen() {
    var mic = el('ts-mic');
    if (!mic || el('ts-listen')) return;
    var wrap = document.createElement('div');
    wrap.id = 'ts-listen';
    wrap.innerHTML =
      '<button class="secondary" id="ts-listen-btn" style="width:100%;margin-top:12px;font-size:16px;padding:15px"></button>' +
      '<div id="ts-listen-box" style="display:none;margin-top:12px"></div>' +
      '<p class="note">قراءة بشرية لأحاديث هذا الباب فقط من مجلس سماع الشيخ القاسم، تشتغل داخل الموقع وتقف عند نهاية الباب. قد تختلف بعض الروايات في التسجيل عن المتن المشكّل أعلاه، وقد يبدأ المقطع قبل الباب أو بعده بثوانٍ قليلة.</p>';
    mic.parentNode.insertBefore(wrap, mic);
    el('ts-listen-btn').textContent = listenLabel();
    el('ts-listen-btn').addEventListener('click', function () {
      var box = el('ts-listen-box');
      var btn = el('ts-listen-btn');
      if (box.style.display === 'none') {
        var ch = currentChapter();
        var src = 'https://www.youtube-nocookie.com/embed/mWE2ryh6Ktg?rel=0&autoplay=1';
        if (ch) src += '&start=' + Math.max(0, ch[2] - 2) + '&end=' + ch[3];
        box.innerHTML = '<iframe id="ts-listen-frame" src="' + src + '" title="مجلس سماع العمدة في الأحكام — الشيخ د. عبد المحسن القاسم" allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen style="width:100%;aspect-ratio:16/9;border:0;border-radius:14px"></iframe>';
        box.style.display = '';
        btn.textContent = 'إخفاء مشغّل السماع';
      } else {
        closeListen();
      }
    });
  }

  /* تسميع باب كامل: يختار الشخص الباب ويسمّع أحاديثه كلها وراء بعضها
     في جلسة واحدة دون ضغط «التالي» بين حديث وحديث، والتصحيح على الباب كله */
  function buildChapterSelector() {
    var sel = el('ts-chapter-select');
    if (!sel || !hadiths) return;
    sel.innerHTML = '';
    CHAPTERS.forEach(function (ch, i) {
      var opt = document.createElement('option');
      opt.value = i;
      opt.textContent = hadiths[ch[0] - 1].chapter + ' (الأحاديث ' + ch[0] + '–' + ch[1] + ')';
      sel.appendChild(opt);
    });
    if (current) {
      for (var i = 0; i < CHAPTERS.length; i++) {
        if (current.n >= CHAPTERS[i][0] && current.n <= CHAPTERS[i][1]) { sel.value = String(i); break; }
      }
    }
  }
  function arabicNum(n) {
    return String(n).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[d]; });
  }
  function startChapter() {
    if (!hadiths) { ensureLoaded(); return; }
    var sel = el('ts-chapter-select');
    var ch = CHAPTERS[Number(sel && sel.value) || 0];
    if (!ch) return;
    var name = hadiths[ch[0] - 1].chapter;
    var texts = [];
    var shown = [];
    for (var n = ch[0]; n <= ch[1]; n++) {
      texts.push(hadiths[n - 1].text);
      shown.push('(' + arabicNum(n) + ') ' + hadiths[n - 1].text);
    }
    stopRecognition(true);
    chapterMode = { from: ch[0], to: ch[1], name: name };
    current = { n: ch[0], chapter: name, text: texts.join(' ') };
    hintIndex = 0;
    finalText = '';
    var title = el('ts-title');
    if (title) title.textContent = name + ' · تسميع الباب كاملًا (الأحاديث ' + ch[0] + '–' + ch[1] + ')';
    var matn = el('ts-matn');
    if (matn) { matn.textContent = shown.join('\n'); matn.classList.add('ts-blur'); matn.style.whiteSpace = 'pre-line'; }
    var toggle = el('ts-toggle');
    if (toggle) toggle.textContent = 'إظهار المتن';
    setTranscript('');
    setTranscriptEditable(true);
    var result = el('ts-result'); if (result) result.style.display = 'none';
    var hint = el('ts-hint'); if (hint) hint.textContent = '';
    var confirm = el('ts-confirm'); if (confirm) confirm.textContent = '';
    closeListen();
    startListening();
    setStatus('سمّع أحاديث ' + name + ' كلها وراء بعضها دون توقف، حديثًا بعد حديث، ثم اضغط «أوقف وصحّح».');
  }
  function setupChapterMode() {
    var mic = el('ts-mic');
    if (!mic || el('ts-chapter')) return;
    var wrap = document.createElement('div');
    wrap.id = 'ts-chapter';
    wrap.innerHTML =
      '<label for="ts-chapter-select">تسميع باب كامل — اختر الباب</label>' +
      '<select id="ts-chapter-select"></select>' +
      '<button class="secondary" id="ts-chapter-start" style="width:100%;margin-top:10px;font-size:16px;padding:15px">ابدأ تسميع الباب كاملًا</button>' +
      '<p class="note">تسمّع أحاديث الباب كلها في جلسة واحدة، حديثًا بعد حديث دون ضغط «التالي»، والتصحيح يكون على الباب كله.</p>';
    mic.parentNode.insertBefore(wrap, mic);
    el('ts-chapter-start').addEventListener('click', startChapter);
    buildChapterSelector();
  }

  function init() {
    // تحميل الأحاديث عند أول فتح لقسم التسميع، دون المساس بسلوك التنقّل القائم
    if (typeof window.showPage === 'function') {
      var originalShowPage = window.showPage;
      window.showPage = function (id, btn) {
        if (id !== 'tasmee') stopRecognition(true);
        originalShowPage(id, btn);
        if (id === 'tasmee') ensureLoaded();
      };
    }
    var sel = el('ts-select');
    if (sel) sel.addEventListener('change', function () { selectHadith(sel.value); });
    var go = el('ts-go');
    if (go) go.addEventListener('click', function () { selectHadith(el('ts-jump').value); });
    var jump = el('ts-jump');
    if (jump) {
      jump.addEventListener('input', function () {
        var v = normalizeDigits(jump.value);
        if (v !== jump.value) jump.value = v;
      });
      jump.addEventListener('keydown', function (e) { if (e.key === 'Enter') selectHadith(jump.value); });
    }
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
    setupChapterMode();
    setupListen();
    setupMic();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
