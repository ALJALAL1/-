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

  /* قراءة الحديث صوتيًا بصوت عربي من الجهاز (Web Speech Synthesis) */
  var speechToken = 0;       // يبطل callbacks القراءة الملغاة
  var speechChunks = [];
  var speechChunkIndex = 0;
  var speechRepeatsLeft = 0;
  var speechPaused = false;

  function setListenStatus(msg) {
    var s = el('ts-listen-status');
    if (s) s.textContent = msg || '';
  }
  function updateListenButtons(active) {
    var pause = el('ts-listen-pause');
    var stop = el('ts-listen-stop');
    if (pause) {
      pause.disabled = !active;
      pause.textContent = speechPaused ? '▶ استئناف' : '⏸ إيقاف مؤقت';
    }
    if (stop) stop.disabled = !active;
  }
  function pickArabicVoice() {
    if (!('speechSynthesis' in window)) return null;
    var voices = window.speechSynthesis.getVoices() || [];
    var arabic = voices.filter(function (v) {
      return /^ar([_-]|$)/i.test(v.lang || '');
    });
    if (!arabic.length) return null;
    return arabic.filter(function (v) { return /^ar[-_]SA$/i.test(v.lang || ''); })[0]
      || arabic.filter(function (v) { return /saudi|arabic|عربي/i.test(v.name || ''); })[0]
      || arabic[0];
  }
  function speechText(text) {
    return String(text || '')
      .replace(/[«»﴿﴾()\[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function splitSpeechChunks(text) {
    var clean = speechText(text);
    if (!clean) return [];
    var parts = clean.match(/[^.؟!؛:]+[.؟!؛:]?/g) || [clean];
    var chunks = [];
    parts.forEach(function (part) {
      var words = part.trim().split(/\s+/).filter(Boolean);
      var chunk = '';
      words.forEach(function (word) {
        if (chunk && (chunk.length + word.length + 1) > 180) {
          chunks.push(chunk);
          chunk = word;
        } else {
          chunk = chunk ? chunk + ' ' + word : word;
        }
      });
      if (chunk) chunks.push(chunk);
    });
    return chunks;
  }
  function stopListening(silent) {
    speechToken++;
    speechChunks = [];
    speechChunkIndex = 0;
    speechRepeatsLeft = 0;
    speechPaused = false;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    updateListenButtons(false);
    if (!silent) setListenStatus('');
  }
  function speakNextChunk(token) {
    if (token !== speechToken) return;
    if (speechChunkIndex >= speechChunks.length) {
      if (speechRepeatsLeft > 1) {
        speechRepeatsLeft--;
        speechChunkIndex = 0;
        setListenStatus('إعادة قراءة الحديث… تبقّى ' + speechRepeatsLeft + ' من مرات التكرار.');
      } else {
        stopListening(true);
        setListenStatus('انتهت قراءة الحديث.');
        return;
      }
    }
    var voice = pickArabicVoice();
    var utterance = new SpeechSynthesisUtterance(speechChunks[speechChunkIndex]);
    utterance.lang = voice ? voice.lang : 'ar-SA';
    if (voice) utterance.voice = voice;
    var rateEl = el('ts-listen-rate');
    utterance.rate = rateEl ? Number(rateEl.value) || 0.9 : 0.9;
    utterance.pitch = 1;
    utterance.onend = function () {
      if (token !== speechToken) return;
      speechChunkIndex++;
      speakNextChunk(token);
    };
    utterance.onerror = function (e) {
      if (token !== speechToken) return;
      if (e && (e.error === 'canceled' || e.error === 'interrupted')) return;
      stopListening(true);
      setListenStatus('تعذّرت القراءة الصوتية في هذا المتصفح. جرّب كروم وتأكد من وجود صوت عربي في إعدادات تحويل النص إلى كلام بالجهاز.');
    };
    window.speechSynthesis.speak(utterance);
  }
  function listenToCurrent() {
    if (!current) { ensureLoaded(); return; }
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setListenStatus('القراءة الصوتية غير مدعومة في هذا المتصفح. جرّب كروم.');
      return;
    }
    stopListening(true);
    speechChunks = splitSpeechChunks(current.text);
    speechChunkIndex = 0;
    var repeatEl = el('ts-listen-repeat');
    speechRepeatsLeft = repeatEl ? Math.max(1, Number(repeatEl.value) || 1) : 1;
    speechPaused = false;
    var token = ++speechToken;
    updateListenButtons(true);
    setListenStatus(pickArabicVoice()
      ? 'جارٍ قراءة الحديث ' + current.n + '…'
      : 'جارٍ محاولة قراءة الحديث ' + current.n + '… إذا لم يظهر صوت عربي، فعّل صوتًا عربيًا من إعدادات تحويل النص إلى كلام في جهازك.');
    speakNextChunk(token);
  }
  function toggleListenPause() {
    if (!('speechSynthesis' in window) || !speechChunks.length) return;
    if (speechPaused) {
      window.speechSynthesis.resume();
      speechPaused = false;
      setListenStatus('استُؤنفت قراءة الحديث.');
    } else {
      window.speechSynthesis.pause();
      speechPaused = true;
      setListenStatus('أُوقفت القراءة مؤقتًا.');
    }
    updateListenButtons(true);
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
    stopListening();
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
        stopListening();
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
    var listen = el('ts-listen');
    if (listen) listen.addEventListener('click', listenToCurrent);
    var listenPause = el('ts-listen-pause');
    if (listenPause) listenPause.addEventListener('click', toggleListenPause);
    var listenStop = el('ts-listen-stop');
    if (listenStop) listenStop.addEventListener('click', function () {
      stopListening(true);
      setListenStatus('أُوقفت قراءة الحديث.');
    });
    if ('speechSynthesis' in window && typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', function () { pickArabicVoice(); });
    }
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
    setupMic();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
