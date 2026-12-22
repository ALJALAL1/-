// شاشة الاسم وتسجيل زيارات «مرافق عمدة الأحكام»
// يُسجَّل الاسم ووقت الدخول في جدول public.visits (إدخال فقط، بلا قراءة).
(function(){
  var SUPABASE_URL='https://mfszcvgoatxdjxoydasp.supabase.co';
  var SUPABASE_ANON_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1mc3pjdmdvYXR4ZGp4b3lkYXNwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3NTg1MjEsImV4cCI6MjExMzMzNDUyMX0._7J_JfXg3OQWscnhzYRkr8QjNJBJzQRgMEQmMEDMsE0';
  var STORE_KEY='umdat_visitor_name';
  function cleanName(v){return (v||'').replace(/\s+/g,' ').trim();}
  function validName(v){
    var n=cleanName(v); if(n.length<5||n.length>60)return false;
    if(!/^[\u0600-\u06FF ]+$/.test(n))return false;
    var parts=n.split(' '); if(parts.length<2)return false;
    return parts.every(function(p){return p.length>=2;});
  }
  function logVisit(name){
    try{
      var ctl=('AbortController' in window)?new AbortController():null;
      var timer=ctl?setTimeout(function(){ctl.abort();},4000):null;
      fetch(SUPABASE_URL+'/rest/v1/visits',{
        method:'POST',keepalive:true,signal:ctl?ctl.signal:undefined,
        headers:{'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY,
                 'Authorization':'Bearer '+SUPABASE_ANON_KEY,'Prefer':'return=minimal',
                 'Content-Profile':'public'},
        body:JSON.stringify({name:name})
      }).then(function(r){
        if(!r.ok&&window.console)console.warn('تسجيل الزيارة لم يصل:',r.status);
      }).catch(function(e){
        if(window.console)console.warn('تسجيل الزيارة لم يصل:',e&&e.message?e.message:e);
      }).finally(function(){if(timer)clearTimeout(timer);});
    }catch(e){/* التسجيل best-effort: لا يعطّل الدخول أبداً */
      if(window.console)console.warn('تسجيل الزيارة لم يصل:',e&&e.message?e.message:e);}
  }
  function enter(name,gate){
    try{localStorage.setItem(STORE_KEY,name);}catch(e){}
    logVisit(name);
    if(gate)gate.remove();
    document.documentElement.classList.remove('name-gate-open');
  }
  function init(){
    var gate=document.getElementById('nameGate');
    var saved=''; try{saved=cleanName(localStorage.getItem(STORE_KEY));}catch(e){}
    if(validName(saved)){enter(saved,gate);return;}
    if(!gate)return;
    document.documentElement.classList.add('name-gate-open');
    var form=document.getElementById('nameGateForm');
    var input=document.getElementById('nameGateInput');
    var err=document.getElementById('nameGateError');
    form.addEventListener('submit',function(ev){
      ev.preventDefault();
      var name=cleanName(input.value);
      if(!validName(name)){
        err.textContent='اكتب اسمك بالعربي من جزأين على الأقل، بدون أرقام أو رموز.';
        err.hidden=false; input.focus(); return;
      }
      enter(name,gate);
    });
    setTimeout(function(){input.focus();},60);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})();
