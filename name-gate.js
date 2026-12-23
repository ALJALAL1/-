// حساب الطالب ومزامنة التقدم والمقترحات — مرافق عمدة الأحكام
// كلمة المرور تُرسل إلى Supabase Auth فقط، ولا تُحفظ في الكود أو التخزين المحلي أو أي جدول.
(function(){
  'use strict';
  var SUPABASE_URL='https://mfszcvgoatxdjxoydasp.supabase.co';
  var SUPABASE_ANON_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1mc3pjdmdvYXR4ZGp4b3lkYXNwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3NTg1MjEsImV4cCI6MjExMzMzNDUyMX0._7J_JfXg3OQWscnhzYRkr8QjNJBJzQRgMEQmMEDMsE0';
  var SESSION_KEY='umdat_auth_session_v1';
  var VISIT_SESSION_KEY='umdat_visit_logged_user';
  var PROGRESS_OWNER_KEY='umdat_progress_owner';
  var session=null, mode='login', syncTimer=null, syncInFlight=false, syncQueued=false, lastSyncFailed=false;

  function $(id){return document.getElementById(id)}
  function cleanName(v){return String(v||'').replace(/\s+/g,' ').trim()}
  function validName(v){
    var n=cleanName(v); if(n.length<5||n.length>60)return false;
    if(!/^[\u0600-\u06FF ]+$/.test(n))return false;
    var parts=n.split(' '); return parts.length>=2&&parts.every(function(p){return p.length>=2});
  }
  function validEmail(v){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'').trim())}
  function displayName(user){
    var meta=(user&&user.user_metadata)||{};
    return cleanName(meta.display_name||meta.full_name||meta.name||'')||'طالب عمدة الأحكام';
  }
  function saveSession(next){
    session=next;
    try{
      if(next)localStorage.setItem(SESSION_KEY,JSON.stringify(next));
      else localStorage.removeItem(SESSION_KEY);
    }catch(e){}
    updateAccountUI();
  }
  function loadSession(){
    try{
      var raw=localStorage.getItem(SESSION_KEY); if(!raw)return null;
      var s=JSON.parse(raw);
      if(!s||!s.access_token||!s.refresh_token||!s.user||!s.user.id)return null;
      return s;
    }catch(e){return null}
  }
  function sessionFrom(data,fallbackName){
    if(!data||!data.access_token||!data.user)return null;
    var user=data.user;
    if(fallbackName&&!(user.user_metadata&&user.user_metadata.display_name)){
      user.user_metadata=Object.assign({},user.user_metadata||{},{display_name:fallbackName});
    }
    return{
      access_token:data.access_token,
      refresh_token:data.refresh_token||'',
      expires_at:data.expires_at||(Math.floor(Date.now()/1000)+(Number(data.expires_in)||3600)),
      user:{id:user.id,email:user.email||'',user_metadata:user.user_metadata||{}}
    };
  }
  function authHeaders(extra){
    return Object.assign({'apikey':SUPABASE_ANON_KEY,'Content-Type':'application/json'},extra||{});
  }
  function restHeaders(extra){
    return authHeaders(Object.assign({
      'Authorization':'Bearer '+(session?session.access_token:SUPABASE_ANON_KEY),
      'Accept-Profile':'public','Content-Profile':'public'
    },extra||{}));
  }
  function request(url,options){
    options=options||{};
    var ctl=('AbortController' in window)?new AbortController():null;
    var timer=ctl?setTimeout(function(){ctl.abort()},12000):null;
    options.signal=ctl?ctl.signal:undefined;
    return fetch(url,options).then(function(res){
      return res.text().then(function(text){
        var body=null; try{body=text?JSON.parse(text):null}catch(e){}
        if(!res.ok){
          var err=new Error((body&&(body.msg||body.message||body.error_description||body.error))||('HTTP '+res.status));
          err.status=res.status;err.body=body;throw err;
        }
        return body;
      });
    }).finally(function(){if(timer)clearTimeout(timer)});
  }
  function friendlyAuthError(err,context){
    var raw=String((err&&err.message)||err||'').toLowerCase();
    if(!navigator.onLine||raw.indexOf('failed to fetch')>=0||raw.indexOf('network')>=0||raw.indexOf('abort')>=0)
      return 'تعذر الاتصال بالشبكة. تحقق من الإنترنت ثم حاول مرة ثانية.';
    if(raw.indexOf('already registered')>=0||raw.indexOf('already exists')>=0||raw.indexOf('user already')>=0)
      return 'هذا الإيميل مسجل من قبل. اختر «تسجيل الدخول» بدل إنشاء حساب جديد.';
    if(raw.indexOf('password')>=0&&(raw.indexOf('short')>=0||raw.indexOf('least')>=0||raw.indexOf('weak')>=0))
      return 'كلمة المرور قصيرة. اكتب ٨ أحرف على الأقل.';
    if(raw.indexOf('invalid login')>=0||raw.indexOf('invalid credentials')>=0||raw.indexOf('invalid email or password')>=0)
      return 'الإيميل أو كلمة المرور غير صحيحة. تأكد منهما وحاول مرة ثانية.';
    if(raw.indexOf('email not confirmed')>=0||raw.indexOf('not confirmed')>=0)
      return 'حسابك يحتاج تأكيد الإيميل أولًا. افتح رسالة التأكيد في بريدك ثم سجّل دخولك.';
    if(raw.indexOf('rate limit')>=0||raw.indexOf('too many')>=0)
      return 'حاولت مرات كثيرة. انتظر قليلًا ثم حاول مرة ثانية.';
    if(raw.indexOf('invalid email')>=0)return 'اكتب إيميلًا صحيحًا.';
    return context==='signup'?'تعذر إنشاء الحساب الآن. حاول مرة ثانية بعد قليل.':'تعذر تسجيل الدخول الآن. حاول مرة ثانية بعد قليل.';
  }
  function setGateMessage(errorText,successText){
    var e=$('authError'),s=$('authSuccess');
    if(e){e.textContent=errorText||'';e.hidden=!errorText}
    if(s){s.textContent=successText||'';s.hidden=!successText}
  }
  function setMode(next){
    mode=next;
    $('authTabLogin').classList.toggle('active',mode==='login');
    $('authTabSignup').classList.toggle('active',mode==='signup');
    $('authTabLogin').setAttribute('aria-selected',mode==='login'?'true':'false');
    $('authTabSignup').setAttribute('aria-selected',mode==='signup'?'true':'false');
    $('authPassword').placeholder=mode==='signup'?'٨ أحرف على الأقل':'كلمة مرورك الحالية';
    $('authNameWrap').hidden=mode!=='signup';
    $('authPassword').autocomplete=mode==='signup'?'new-password':'current-password';
    $('authSubmit').textContent=mode==='signup'?'إنشاء الحساب والدخول':'دخول التطبيق';
    $('authForgot').hidden=mode!=='login';
    setGateMessage('','');
  }
  function trapGateFocus(ev){
    if(ev.key!=='Tab')return;
    var gate=$('nameGate');if(!gate||gate.hidden)return;
    var items=gate.querySelectorAll('button:not([disabled]),input,a[href]');
    var visible=[].filter.call(items,function(el){return el.offsetParent!==null});
    if(!visible.length)return;
    var first=visible[0],last=visible[visible.length-1];
    if(ev.shiftKey&&document.activeElement===first){ev.preventDefault();last.focus()}
    else if(!ev.shiftKey&&document.activeElement===last){ev.preventDefault();first.focus()}
  }
  function showGate(){
    var gate=$('nameGate'); if(gate)gate.hidden=false;
    document.documentElement.classList.add('auth-gate-open');
    document.documentElement.classList.remove('auth-known');
  }
  function hideGate(){
    var gate=$('nameGate'); if(gate)gate.hidden=true;
    document.documentElement.classList.remove('auth-gate-open');
  }
  function updateGreeting(){
    var el=$('userGreeting'); if(!el)return;
    if(!session){el.hidden=true;el.textContent='';el.removeAttribute('title');el.removeAttribute('aria-label');return}
    var name=displayName(session.user),text='مرحبًا، '+name;
    el.textContent=text;el.title=text;el.setAttribute('aria-label',text);el.hidden=false;
  }
  function setSyncStatus(text,failed){
    lastSyncFailed=!!failed;
    ['syncStatus','accountSyncStatus'].forEach(function(id){var el=$(id);if(el)el.textContent=text});
    ['syncRetry','accountRetry'].forEach(function(id){var el=$(id);if(el)el.hidden=!failed});
  }
  function updateAccountUI(){
    updateGreeting();
    var info=$('accountInfo');
    if(info){
      info.textContent=session
        ?('مسجل دخولك باسم '+displayName(session.user)+' ('+(session.user.email||'')+'). تقدمك يرجع لك من أي جهاز بعد تسجيل الدخول.')
        :'لم تسجل دخولك بعد.';
    }
    if(!session)setSyncStatus('سجّل دخولك لحفظ تقدمك في حسابك.',false);
  }
  function logVisitOnce(){
    if(!session)return;
    var name=displayName(session.user);
    try{
      if(sessionStorage.getItem(VISIT_SESSION_KEY)===session.user.id)return;
      sessionStorage.setItem(VISIT_SESSION_KEY,session.user.id);
    }catch(e){}
    fetch(SUPABASE_URL+'/rest/v1/visits',{
      method:'POST',keepalive:true,
      headers:restHeaders({'Prefer':'return=minimal'}),
      body:JSON.stringify({name:name,user_id:session.user.id})
    }).catch(function(){/* تسجيل الزيارة لا يمنع الدخول أبدًا */});
  }
  function progressPayload(){
    var d=window.UmdatProgress.getData();
    return{
      user_id:session.user.id,
      display_name:displayName(session.user),
      states:d.states,logs:d.logs,deadline:d.deadline,target:d.target,progress_meta:d.meta||{},
      client_updated_at:new Date(d.updatedAt||Date.now()).toISOString()
    };
  }
  function fetchServerProgress(){
    var url=SUPABASE_URL+'/rest/v1/user_progress?select=user_id,display_name,states,logs,deadline,target,progress_meta,client_updated_at,updated_at&user_id=eq.'+encodeURIComponent(session.user.id)+'&limit=1';
    return request(url,{headers:restHeaders()}).then(function(rows){
      if(!rows||!rows.length)return null;
      var r=rows[0];
      return{version:2,states:r.states||{},logs:r.logs||[],deadline:r.deadline||'5 شوال',target:r.target||11,meta:r.progress_meta||{},
        updatedAt:Date.parse(r.client_updated_at||r.updated_at||'')||0};
    });
  }
  function saveServerProgress(retried){
    if(!session)return Promise.resolve(false);
    if(!navigator.onLine){setSyncStatus('أنت دون اتصال. تقدمك محفوظ على هذا الجهاز وسيُزامَن عند عودة الإنترنت.',true);return Promise.resolve(false)}
    if(syncInFlight){syncQueued=true;return Promise.resolve(false)}
    syncInFlight=true;setSyncStatus('جارٍ حفظ تقدمك في حسابك…',false);
    /* دمج مع نسخة الخادم قبل كل كتابة حتى لا يطغى جهاز على تقدم جهاز آخر */
    return fetchServerProgress().then(function(server){
      if(server){
        var merged=window.UmdatProgress.mergeProgress(window.UmdatProgress.getData(),server);
        window.UmdatProgress.applyProgress(merged);
      }
    }).catch(function(){/* تعذر القراءة: نكتب المحلي كما هو بدل فقدانه */}).then(function(){
    return request(SUPABASE_URL+'/rest/v1/user_progress?on_conflict=user_id',{
      method:'POST',
      headers:restHeaders({'Prefer':'resolution=merge-duplicates,return=minimal'}),
      body:JSON.stringify(progressPayload())
    }).then(function(){
      setSyncStatus('تم حفظ تقدمك في حسابك.',false);return true;
    }).catch(function(err){
      if(err&&err.status===401)return retried?false:refreshSession().then(function(ok){return ok?saveServerProgress(true):false});
      setSyncStatus('تعذر حفظ تقدمك في الحساب. هو محفوظ على هذا الجهاز، واضغط إعادة المحاولة عند عودة الاتصال.',true);
      return false;
    });
    }).finally(function(){
      syncInFlight=false;
      if(syncQueued){syncQueued=false;scheduleSync(300)}
    });
  }
  function scheduleSync(delay){
    if(!session)return;
    clearTimeout(syncTimer);
    syncTimer=setTimeout(saveServerProgress,delay==null?900:delay);
  }
  function initialSync(retried){
    if(!session)return Promise.resolve();
    if(!navigator.onLine){setSyncStatus('أنت دون اتصال. تقدمك محفوظ على هذا الجهاز وسيُزامَن عند عودة الإنترنت.',true);return Promise.resolve()}
    setSyncStatus('جارٍ تحميل تقدمك من حسابك…',false);
    return fetchServerProgress().then(function(server){
      var local=window.UmdatProgress.getData();
      var owner='';try{owner=localStorage.getItem(PROGRESS_OWNER_KEY)||''}catch(e){}
      var base=local;
      if(owner&&owner!==session.user.id){
        // تقدم جهاز يخص طالبًا آخر: احفظه جانبًا ولا تخلطه بحساب الداخل الجديد
        try{localStorage.setItem('umdat_progress_backup_'+owner,JSON.stringify(local))}catch(e){}
        base={version:2,states:{},logs:[],deadline:'5 شوال',target:11,updatedAt:0};
      }else{
        try{
          var backup=localStorage.getItem('umdat_progress_backup_'+session.user.id);
          if(backup)base=window.UmdatProgress.mergeProgress(local,JSON.parse(backup));
        }catch(e){}
      }
      var merged=server?window.UmdatProgress.mergeProgress(base,server):base;
      window.UmdatProgress.applyProgress(merged);
      try{localStorage.setItem(PROGRESS_OWNER_KEY,session.user.id)}catch(e){}
      return saveServerProgress();
    }).catch(function(err){
      if(err&&err.status===401)return retried?null:refreshSession().then(function(ok){return ok?initialSync(true):null});
      setSyncStatus('تعذر تحميل تقدم الحساب الآن. تقدم هذا الجهاز محفوظ، واضغط إعادة المحاولة.',true);
    });
  }
  function refreshSession(){
    if(!session||!session.refresh_token)return Promise.resolve(false);
    return request(SUPABASE_URL+'/auth/v1/token?grant_type=refresh_token',{
      method:'POST',headers:authHeaders(),body:JSON.stringify({refresh_token:session.refresh_token})
    }).then(function(data){
      var next=sessionFrom(data,displayName(session.user));
      if(!next)return false;
      saveSession(next);return true;
    }).catch(function(){return false});
  }
  function enterApp(){
    hideGate();updateAccountUI();logVisitOnce();initialSync();
  }
  function validateCredentials(requireName){
    var name=cleanName($('authName').value),email=$('authEmail').value.trim().toLowerCase(),password=$('authPassword').value;
    if(requireName&&!validName(name))return{error:'اكتب اسمك بالعربي من جزأين على الأقل، بدون أرقام أو رموز.'};
    if(!validEmail(email))return{error:'اكتب إيميلًا صحيحًا.'};
    if(requireName&&password.length<8)return{error:'كلمة المرور قصيرة. اكتب ٨ أحرف على الأقل.'};
    if(!requireName&&password.length<1)return{error:'اكتب كلمة المرور.'};
    return{name:name,email:email,password:password};
  }
  function setBusy(busy){
    $('authSubmit').disabled=busy;
    $('authSubmit').textContent=busy?'جارٍ التنفيذ…':(mode==='signup'?'إنشاء الحساب والدخول':'دخول التطبيق');
  }
  function submitAuth(ev){
    ev.preventDefault();setGateMessage('','');
    var v=validateCredentials(mode==='signup');
    if(v.error){setGateMessage(v.error,'');return}
    setBusy(true);
    var done=function(){setBusy(false);$('authPassword').value=''};
    if(mode==='signup'){
      request(SUPABASE_URL+'/auth/v1/signup?redirect_to='+encodeURIComponent(window.location.origin+window.location.pathname),{
        method:'POST',headers:authHeaders(),
        body:JSON.stringify({email:v.email,password:v.password,data:{display_name:v.name}})
      }).then(function(data){
        var next=sessionFrom(data,v.name);
        if(next){saveSession(next);enterApp();return}
        if(data&&Array.isArray(data.identities)&&data.identities.length===0){
          setMode('login');setGateMessage('هذا الإيميل مسجل من قبل. سجّل دخولك بكلمة المرور.','');return;
        }
        setMode('login');
        setGateMessage('','تم إنشاء حسابك. أكّد إيميلك من رسالة التأكيد في بريدك، ثم سجّل دخولك هنا.');
      }).catch(function(err){setGateMessage(friendlyAuthError(err,'signup'),'');}).finally(done);
    }else{
      request(SUPABASE_URL+'/auth/v1/token?grant_type=password',{
        method:'POST',headers:authHeaders(),body:JSON.stringify({email:v.email,password:v.password})
      }).then(function(data){
        var next=sessionFrom(data,'');
        if(!next)throw new Error('invalid login');
        saveSession(next);enterApp();
      }).catch(function(err){setGateMessage(friendlyAuthError(err,'login'),'');}).finally(done);
    }
  }
  function forgotPassword(){
    setGateMessage('','');
    var email=$('authEmail').value.trim().toLowerCase();
    if(!validEmail(email)){setGateMessage('اكتب إيميلك أولًا، ثم اضغط «نسيت كلمة المرور؟».','');$('authEmail').focus();return}
    var redirect=window.location.origin+window.location.pathname;
    request(SUPABASE_URL+'/auth/v1/recover?redirect_to='+encodeURIComponent(redirect),{
      method:'POST',headers:authHeaders(),body:JSON.stringify({email:email})
    }).then(function(){
      setGateMessage('','إذا كان هذا الإيميل مسجلًا، بتصلك رسالة لتعيين كلمة مرور جديدة.');
    }).catch(function(err){setGateMessage(friendlyAuthError(err,'login'),'');});
  }
  function recoverySessionFromHash(){
    if(!window.location.hash||window.location.hash.indexOf('access_token=')<0)return null;
    var params=new URLSearchParams(window.location.hash.slice(1));
    if(params.get('type')!=='recovery')return null;
    return{
      access_token:params.get('access_token')||'',refresh_token:params.get('refresh_token')||'',
      expires_at:Math.floor(Date.now()/1000)+(Number(params.get('expires_in'))||3600),
      user:{id:'recovery',email:'',user_metadata:{}}
    };
  }
  function submitReset(ev){
    ev.preventDefault();
    var password=$('authNewPassword').value,err=$('authResetError');
    if(password.length<8){err.textContent='كلمة المرور قصيرة. اكتب ٨ أحرف على الأقل.';err.hidden=false;return}
    err.hidden=true;
    request(SUPABASE_URL+'/auth/v1/user',{
      method:'PUT',headers:authHeaders({'Authorization':'Bearer '+session.access_token}),
      body:JSON.stringify({password:password})
    }).then(function(user){
      $('authNewPassword').value='';
      session.user={id:user.id,email:user.email||'',user_metadata:user.user_metadata||{}};
      saveSession(session);
      history.replaceState(null,'',window.location.pathname+window.location.search);
      $('authResetForm').hidden=true;$('authForm').hidden=false;
      enterApp();
    }).catch(function(e){
      err.textContent=friendlyAuthError(e,'login');err.hidden=false;
    });
  }
  function logout(){
    var finish=function(){
      saveSession(null);
      try{sessionStorage.removeItem(VISIT_SESSION_KEY)}catch(e){}
      setMode('login');showGate();updateAccountUI();
      if(window.announce)announce('تم تسجيل خروجك. تقدمك محفوظ في حسابك.');
    };
    if(!session){finish();return}
    request(SUPABASE_URL+'/auth/v1/logout',{
      method:'POST',headers:authHeaders({'Authorization':'Bearer '+session.access_token}),body:'{}'
    }).catch(function(){}).finally(finish);
  }
  function deleteAccount(){
    var status=$('deleteAccountStatus'),btn=$('deleteAccountBtn');
    function show(t){if(status)status.textContent=t}
    if(!session){show('سجّل دخولك أولًا.');return}
    if(!confirm('حذف حسابك نهائيًا؟ سيُحذف حسابك وتقدمك ومقترحاتك وسجل دخولك من الخادم، ولا يمكن التراجع.'))return;
    if(!confirm('تأكيد أخير: هل أنت متأكد تمامًا من حذف الحساب؟'))return;
    if(btn)btn.disabled=true;show('جارٍ حذف حسابك…');
    request(SUPABASE_URL+'/rest/v1/rpc/delete_my_account',{
      method:'POST',headers:restHeaders(),body:'{}'
    }).then(function(){
      try{localStorage.removeItem(PROGRESS_OWNER_KEY);sessionStorage.removeItem(VISIT_SESSION_KEY)}catch(e){}
      if(window.UmdatProgress)window.UmdatProgress.applyProgress({version:2,states:{},logs:[],deadline:'5 شوال',target:11,updatedAt:Date.now(),meta:{stateTimes:{},deletedStates:{},clearedAt:Date.now()}});
      saveSession(null);setMode('login');showGate();updateAccountUI();
      setGateMessage('','تم حذف حسابك وبياناتك. جزاك الله خيرًا.');
    }).catch(function(err){
      if(btn)btn.disabled=false;
      show(err&&err.status===404?'حذف الحساب غير مفعّل على الخادم بعد. تواصل مع إدارة التطبيق لحذف حسابك.':'تعذر حذف الحساب الآن. حاول مرة ثانية، أو تواصل مع إدارة التطبيق.');
    });
  }
  function submitFeedback(ev){
    ev.preventDefault();
    var kind=$('feedbackKind').value,message=$('feedbackMessage').value.trim(),status=$('feedbackStatus'),btn=$('feedbackSubmit');
    function show(text,isError){status.textContent=text;status.style.color=isError?'var(--red)':'var(--green)'}
    if(!session){show('سجّل دخولك أولًا عشان نعرف صاحب الرسالة.',true);return}
    if(['اقتراح','شكوى','ملاحظة'].indexOf(kind)<0){show('اختر نوع الرسالة.',true);return}
    if(message.length<3){show('اكتب رسالتك أولًا، لا ترسلها فارغة.',true);$('feedbackMessage').focus();return}
    if(message.length>1000){show('رسالتك طويلة جدًا. اختصرها في ١٠٠٠ حرف أو أقل.',true);return}
    btn.disabled=true;btn.textContent='جارٍ الإرسال…';show('جارٍ إرسال رسالتك…',false);
    request(SUPABASE_URL+'/rest/v1/feedback',{
      method:'POST',headers:restHeaders({'Prefer':'return=minimal'}),
      body:JSON.stringify({user_id:session.user.id,display_name:displayName(session.user),kind:kind,message:message})
    }).then(function(){
      $('feedbackMessage').value='';show('وصلت رسالتك، جزاك الله خيرًا. بنراجعها بإذن الله.',false);
    }).catch(function(err){
      if(err&&err.status===401){if(ev.__retried){show('انتهت جلستك. سجّل دخولك مرة ثانية ثم أرسل رسالتك.',true);return}refreshSession().then(function(ok){if(ok){ev.__retried=true;submitFeedback(ev)}});return}
      show(!navigator.onLine?'تعذر الإرسال لأنك دون اتصال. رسالتك باقية هنا، حاول عند عودة الإنترنت.':'تعذر إرسال رسالتك الآن. حاول مرة ثانية بعد قليل.',true);
    }).finally(function(){btn.disabled=false;btn.textContent='إرسال'});
  }
  function init(){
    $('authTabLogin').addEventListener('click',function(){setMode('login')});
    $('authTabSignup').addEventListener('click',function(){setMode('signup')});
    $('authForm').addEventListener('submit',submitAuth);
    $('authForgot').addEventListener('click',forgotPassword);
    $('authResetForm').addEventListener('submit',submitReset);
    $('logoutBtn').addEventListener('click',logout);
    var delBtn=$('deleteAccountBtn');if(delBtn)delBtn.addEventListener('click',deleteAccount);
    document.addEventListener('keydown',trapGateFocus);
    ['syncRetry','accountRetry'].forEach(function(id){var el=$(id);if(el)el.addEventListener('click',function(){initialSync()})});
    var feedback=$('feedbackForm');if(feedback)feedback.addEventListener('submit',submitFeedback);
    window.addEventListener('umdat:progress-changed',function(){scheduleSync()});
    window.addEventListener('online',function(){if(session&&(lastSyncFailed||true))initialSync()});
    setMode('login');
    var recovery=recoverySessionFromHash();
    if(recovery){
      session=recovery;showGate();
      $('authForm').hidden=true;$('authResetForm').hidden=false;
      document.querySelector('.auth-tabs').hidden=true;
      $('nameGateTitle').textContent='كلمة مرور جديدة';
      return;
    }
    session=loadSession();
    if(session){
      hideGate();updateAccountUI();
      var expired=session.expires_at&&session.expires_at*1000<Date.now()+60000;
      if(expired&&navigator.onLine){
        refreshSession().then(function(ok){
          if(ok)enterApp();
          else if(!navigator.onLine)enterApp();
          else{saveSession(null);showGate();setGateMessage('انتهت جلستك. سجّل دخولك مرة ثانية.','')}
        });
      }else enterApp();
    }else{showGate();updateAccountUI()}
  }
  // واجهة صغيرة للاختبارات دون كشف كلمة المرور أو الجلسة
  window.UmdatAuthTest={validName:validName,validEmail:validEmail,friendlyAuthError:friendlyAuthError,displayName:displayName};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})();
