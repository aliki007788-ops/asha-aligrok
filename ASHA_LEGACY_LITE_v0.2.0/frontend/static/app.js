const API = window.location.origin;
let category = 'general';
let history = [];
let loading = false;
let streamBot = null;
let conversationId = null;
let capabilities = {};
let configuredModels = [];
let selectedEngineId = 'offline-core';
let workbenchTab = 'history';

const THEMES = {
  orange:{orange:'#FF7A54',orange2:'#FFA382',orange3:'#F2653A',soft:'#FFF3ED',orangeRgb:'255,122,84',orange2Rgb:'255,163,130'},
  purple:{orange:'#8B5CF6',orange2:'#A78BFA',orange3:'#6D28D9',soft:'#F3F0FF',orangeRgb:'139,92,246',orange2Rgb:'167,139,250'},
  green:{orange:'#10B981',orange2:'#34D399',orange3:'#047857',soft:'#ECFDF5',orangeRgb:'16,185,129',orange2Rgb:'52,211,153'},
  blue:{orange:'#3B82F6',orange2:'#60A5FA',orange3:'#1D4ED8',soft:'#EFF6FF',orangeRgb:'59,130,246',orange2Rgb:'96,165,250'},
  pink:{orange:'#EC4899',orange2:'#F472B6',orange3:'#BE185D',soft:'#FDF2F8',orangeRgb:'236,72,153',orange2Rgb:'244,114,182'}
};

const WELCOME = {
  shopping:'سلام! 🛍️ به دستیار فروشگاه و خرید خوش آمدی. چه محصول یا خدمتی را بررسی کنیم؟',
  clinic:'سلام! 🏥 می‌توانم در فهم اطلاعات عمومی سلامت و آماده‌سازی پرسش‌های پزشکی کمک کنم؛ تشخیص یا تجویز جایگزین متخصص نیست.',
  realestate:'سلام! 🏠 برای خرید، فروش یا اجاره ملک چه اطلاعاتی نیاز داری؟',
  education:'سلام! 📚 موضوع درسی یا مهارتی را بگو تا مرحله‌به‌مرحله بررسی کنیم.',
  restaurant:'سلام! 🍕 درباره منو، سفارش یا مدیریت رستوران چه کمکی لازم داری؟',
  legal:'سلام! ⚖️ پرسش حقوقی‌ات را همراه با کشور یا حوزه قضایی مطرح کن.',
  finance:'سلام! 💰 موضوع مالی را توضیح بده تا گزینه‌ها و ریسک‌ها را بررسی کنیم.',
  support:'سلام! 🔧 دستگاه، نرم‌افزار یا خطایی که با آن روبه‌رو شده‌ای را توضیح بده.',
  general:'سلام! من آشا هستم؛ دستیار چندمنظوره‌ات. بگو چه کاری را شروع کنیم.'
};

function apiFetch(path, options={}) {
  const method = (options.method || 'GET').toUpperCase();
  return fetch(path, {
    ...options,
    credentials:'same-origin',
    cache:'no-store',
    headers:{ ...(options.headers || {}), ...(options.body && !(options.body instanceof FormData) ? {'Content-Type':'application/json'} : {}) }
  }).then(async response => {
    const ct = response.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) throw new Error(typeof data === 'object' ? (data.detail || `HTTP ${response.status}`) : `HTTP ${response.status}`);
    return data;
  });
}

function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function setTheme(name) {
  const t = THEMES[name] || THEMES.orange;
  const root = document.documentElement.style;
  root.setProperty('--orange', t.orange);
  root.setProperty('--orange2', t.orange2);
  root.setProperty('--orange3', t.orange3);
  root.setProperty('--soft', t.soft);
  root.setProperty('--orange-rgb', t.orangeRgb);
  root.setProperty('--orange2-rgb', t.orange2Rgb);
  localStorage.setItem('asha-theme', name);
  document.querySelectorAll('.swatch').forEach(sw => sw.classList.remove('active'));
  document.querySelector('.sw-' + name)?.classList.add('active');
}
function setMode(mode) {
  const m = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-mode', m);
  localStorage.setItem('asha-mode', m);
  document.getElementById('mode-light-btn')?.classList.toggle('active', m === 'light');
  document.getElementById('mode-dark-btn')?.classList.toggle('active', m === 'dark');
  const root = document.documentElement.style;
  if (m === 'dark') {
    Object.entries({'--bg':'#0A0A16','--text':'#F3F1FB','--muted':'#9795B3','--border':'rgba(255,255,255,.09)','--soft':'rgba(255,255,255,.045)','--orange':'#8B7CFF','--orange2':'#A99CFF','--orange3':'#FF7CC0','--orange-rgb':'139,124,255','--orange2-rgb':'169,156,255','--grad':'linear-gradient(135deg,#A99CFF 0%,#8B7CFF 50%,#FF7CC0 100%)'}).forEach(([k,v])=>root.setProperty(k,v));
    document.querySelectorAll('.swatch').forEach(sw => sw.classList.remove('active'));
    document.querySelector('.sw-purple')?.classList.add('active');
  } else {
    ['--bg','--text','--muted','--border','--soft','--grad'].forEach(k => root.removeProperty(k));
    setTheme(localStorage.getItem('asha-theme') || 'orange');
  }
  try { const wa=window.Eitaa?.WebApp; if(wa){wa.setHeaderColor(m==='dark'?'#0A0A16':'#FF6A3D');wa.setBackgroundColor(m==='dark'?'#0A0A16':'#FBF6F1');} } catch (_) {}
}

function updateSideWidth() {
  const panelOpen = document.getElementById('side-panel')?.classList.contains('open');
  const railCollapsed = document.body.classList.contains('rail-collapsed');
  document.documentElement.style.setProperty('--side-width', panelOpen ? 'var(--panel)' : (railCollapsed ? '0px' : 'var(--rail)'));
}
function closeAllOverlays() {
  closeWorkbench();
  closePanel(); closeAvatarMenu(); closeAssistMenu(); closeThemeMenu(); closePricing(); closeAuth();
  document.getElementById('model-menu')?.classList.add('hidden');
}
function openPanel() {
  closeAvatarMenu(); closeAssistMenu(); closeThemeMenu(); closePricing(); closeAuth();
  document.getElementById('side-panel')?.classList.add('open');
  document.getElementById('panel-backdrop')?.classList.remove('hidden');
  updateSideWidth();
}
function closePanel() {
  document.getElementById('side-panel')?.classList.remove('open');
  document.getElementById('panel-backdrop')?.classList.add('hidden');
  updateSideWidth();
}
function toggleAvatarMenu() {
  const menu=document.getElementById('avatar-menu');
  if(menu.classList.contains('open')) return closeAvatarMenu();
  closePanel(); closeAssistMenu(); closeThemeMenu(); closePricing(); closeAuth();
  menu.classList.add('open'); document.getElementById('avatar-backdrop')?.classList.remove('hidden');
}
function closeAvatarMenu() { document.getElementById('avatar-menu')?.classList.remove('open'); document.getElementById('avatar-backdrop')?.classList.add('hidden'); }
function toggleAssistMenu() {
  const menu=document.getElementById('assist-menu');
  if(menu.classList.contains('open')) return closeAssistMenu();
  closeAvatarMenu(); closeThemeMenu(); closePricing(); closeAuth();
  menu.classList.remove('hidden'); requestAnimationFrame(()=>menu.classList.add('open'));
}
function closeAssistMenu(){const m=document.getElementById('assist-menu');if(!m)return;m.classList.remove('open');setTimeout(()=>m.classList.add('hidden'),300);}
function toggleThemeMenu(){
  const m=document.getElementById('theme-menu'); if(m.classList.contains('open'))return closeThemeMenu();
  closeAvatarMenu();closeAssistMenu();closePricing();closeAuth();m.classList.remove('hidden');
  const saved=localStorage.getItem('asha-theme')||'orange';document.querySelectorAll('.swatch').forEach(sw=>sw.classList.remove('active'));
  document.querySelector('.sw-'+saved)?.classList.add('active');const mode=localStorage.getItem('asha-mode')||'light';
  document.getElementById('mode-light-btn')?.classList.toggle('active',mode==='light');document.getElementById('mode-dark-btn')?.classList.toggle('active',mode==='dark');requestAnimationFrame(()=>m.classList.add('open'));
}
function closeThemeMenu(){const m=document.getElementById('theme-menu');if(!m)return;m.classList.remove('open');setTimeout(()=>m.classList.add('hidden'),250);}
function openPricing(){closePanel();closeAvatarMenu();closeAssistMenu();closeThemeMenu();closeAuth();const b=document.getElementById('pricing-backdrop');b.classList.remove('hidden');requestAnimationFrame(()=>b.classList.add('open'));}
function closePricing(){const b=document.getElementById('pricing-backdrop');if(!b)return;b.classList.remove('open');setTimeout(()=>b.classList.add('hidden'),300);}
function openAuth(){closePanel();closeAvatarMenu();closeAssistMenu();closeThemeMenu();closePricing();const b=document.getElementById('auth-backdrop');b.classList.remove('hidden');requestAnimationFrame(()=>b.classList.add('open'));}
function closeAuth(){const b=document.getElementById('auth-backdrop');if(!b)return;b.classList.remove('open');setTimeout(()=>b.classList.add('hidden'),300);}
function toggleRail(){const collapsed=document.body.classList.toggle('rail-collapsed');document.getElementById('rail-open-btn')?.classList.toggle('hidden',!collapsed);updateSideWidth();}
function toggleModels(){closeAvatarMenu();closeAssistMenu();closeThemeMenu();const m=document.getElementById('model-menu');m.classList.toggle('hidden');loadModels();}
function pickModel(id){
  const model=configuredModels.find(x=>x.id===id);
  if(!model){toast('این مدل در سرور آشا پیکربندی نشده است.');return;}
  document.getElementById('model-label').textContent=model.label;
  document.getElementById('model-menu').classList.add('hidden');
  toast(model.available?'موتور فعال سرور: '+model.label:'این موتور در دسترس نیست.');
}
function focusComposer(){document.getElementById('user-input')?.focus();}
function showChatUI(){document.getElementById('empty-state')?.classList.add('hidden');document.getElementById('messages')?.classList.remove('hidden');}
function goHome(){
  if(loading){toast('پاسخ فعلی هنوز در حال دریافت است.');return;}
  history=[];conversationId=null;category='general';
  const box=document.getElementById('messages');if(box)box.innerHTML='';box?.classList.add('hidden');document.getElementById('empty-state')?.classList.remove('hidden');
  closeAllOverlays();try{window.Eitaa?.WebApp?.BackButton?.hide();}catch(_){}
}
function goJarchiyaHome(){toast('پیوند صفحه اصلی جارچیا در استقرار نهایی تنظیم می‌شود.');}
function selectCategory(cat,title){
  category=cat;history=[];conversationId=null;const box=document.getElementById('messages');box.innerHTML='';
  addMsg(WELCOME[cat]||WELCOME.general,'bot');showChatUI();
  haptic('light');closeAllOverlays();try{window.Eitaa?.WebApp?.BackButton?.show();}catch(_){}setTimeout(focusComposer,150);
}
function onEnter(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendMessage();}}
function autoGrow(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight,140)+'px';}
function scrollMsgToTop(el){if(!el)return;requestAnimationFrame(()=>el.scrollIntoView({behavior:'smooth',block:'start'}));}
function addMsg(text,type){const box=document.getElementById('messages');const div=document.createElement('div');div.className='msg '+type;div.textContent=text;box.appendChild(div);return div;}
function showTyping(){const box=document.getElementById('messages');const div=document.createElement('div');div.id='typing';div.className='typing-wrap';div.innerHTML='<div class="dots"><span></span><span></span><span></span></div><div id="cold-hint" class="cold-hint">در حال آماده‌سازی پاسخ...</div>';box.appendChild(div);}
function removeTyping(){document.getElementById('typing')?.remove();}
function setLoading(value){loading=value;const b=document.getElementById('send-btn');if(b)b.disabled=value;}
function haptic(type){try{const hf=window.Eitaa?.WebApp?.HapticFeedback;if(!hf)return;if(type==='light')hf.impactOccurred('light');if(type==='success')hf.notificationOccurred('success');if(type==='error')hf.notificationOccurred('error');}catch(_) {}}

async function sendMessage(){
  if(loading)return;
  const input=document.getElementById('user-input');const message=input.value.trim();if(!message)return;
  showChatUI();input.value='';autoGrow(input);const userDiv=addMsg(message,'user');scrollMsgToTop(userDiv);
  history.push({role:'user',content:message});setLoading(true);showTyping();
  const coldTimer=setTimeout(()=>{const h=document.getElementById('cold-hint');if(h)h.style.display='block';},4000);
  let fullText='';
  try{
    const response=await fetch(`${API}/chat/stream`,{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({message,category,conversation_id:conversationId,deep_think:!!document.getElementById('deep-think')?.checked,engine_id:selectedEngineId})
    });
    if(!response.ok||!response.body)throw new Error(`خطای سرور: HTTP ${response.status}`);
    clearTimeout(coldTimer);removeTyping();streamBot=addMsg('','bot');
    const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
    const consume=(line)=>{
      if(!line.startsWith('data:'))return;
      try{
        const data=JSON.parse(line.slice(5).trim());
        if(data.conversation_id)conversationId=data.conversation_id;
        if(data.content){fullText+=data.content;streamBot.textContent=fullText;}
        if(data.error){fullText+=(fullText?'\n\n':'')+'خطای موتور: '+data.error;streamBot.textContent=fullText;}
      }catch(err){console.warn('ردیف SSE نامعتبر نادیده گرفته شد',err);}
    };
    while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines)consume(line.trimEnd());}
    buffer+=decoder.decode();if(buffer.trim())consume(buffer.trim());
    if(!fullText){fullText='پاسخی دریافت نشد. دوباره تلاش کن.';streamBot.textContent=fullText;}
    history.push({role:'assistant',content:fullText});haptic('success');
  }catch(err){
    clearTimeout(coldTimer);removeTyping();console.error(err);if(streamBot&&!fullText)streamBot.remove();
    addMsg('ارتباط با سرور برقرار نشد: '+(err.message||'خطای نامشخص'),'bot');haptic('error');
  }finally{streamBot=null;setLoading(false);input.focus();}
}

async function loadModels(){
  try{
    const result=await apiFetch('/api/v1/models');configuredModels=result.items||[];
    const menu=document.getElementById('model-menu');menu.innerHTML='';
    configuredModels.forEach(model=>{const b=document.createElement('button');b.type='button';b.textContent=model.label;b.onclick=()=>pickModel(model.id);menu.appendChild(b);});
    const active=configuredModels.find(x=>x.id===result.active)||configuredModels[0];
    if(active)document.getElementById('model-label').textContent=active.label;
  }catch(err){console.warn(err);}
}
async function loadCapabilities(){
  try{capabilities=await apiFetch('/api/v1/capabilities');}
  catch(err){console.warn('دریافت قابلیت‌ها ناموفق بود',err);}
}
function toastCapability(key){
  const cap=capabilities[key];
  if(cap?.available){toast('این قابلیت آماده اتصال است؛ ابزار مربوط از مسیر API فعال می‌شود.');return;}
  toast(cap?.reason||'این قابلیت در نسخه فعلی فعال نیست.');
}
async function showConversationHistory(){
  try{
    const data=await apiFetch('/api/v1/conversations');const rows=data.items||[];
    if(!rows.length){toast('هنوز گفتگویی ذخیره نشده است.');return;}
    const chooser=rows.slice(0,12).map((x,i)=>`${i+1}. ${x.title}`).join('\n');
    const choice=prompt('شماره گفتگوی موردنظر را وارد کن:\n'+chooser);
    const index=Number(choice)-1;if(!Number.isInteger(index)||index<0||index>=Math.min(rows.length,12))return;
    const selected=rows[index];const detail=await apiFetch(`/api/v1/conversations/${selected.id}/messages`);
    conversationId=selected.id;category=selected.category||'general';history=[];
    const box=document.getElementById('messages');box.innerHTML='';
    (detail.items||[]).forEach(m=>{if(m.role==='user'||m.role==='assistant'){addMsg(m.content,m.role==='user'?'user':'bot');history.push({role:m.role,content:m.content});}});
    showChatUI();closePanel();scrollBottom();
  }catch(err){toast('بارگذاری تاریخچه ناموفق بود: '+err.message);}
}
function scrollBottom(){const box=document.getElementById('workspace');box.scrollTop=box.scrollHeight;}
async function showMemories(){
  try{
    const data=await apiFetch('/api/v1/memories');const items=data.items||[];
    const summary=items.length?items.map((m,i)=>`${i+1}. ${m.content}`).join('\n'):'حافظه‌ای ذخیره نشده است.';
    const action=prompt('حافظه‌های ذخیره‌شده:\n'+summary+'\n\nبرای افزودن حافظه، متن را وارد کن؛ برای لغو خالی بگذار.');
    if(action&&action.trim()){await apiFetch('/api/v1/memories',{method:'POST',body:JSON.stringify({content:action.trim(),kind:'general'})});toast('حافظه ذخیره شد.');}
  }catch(err){toast('مدیریت حافظه ناموفق بود: '+err.message);}
}
async function showSkills(){
  try{const data=await apiFetch('/api/v1/skills');toast((data.items||[]).map(x=>`${x.name}: ${x.status==='ready'?'آماده':'در برنامه'}`).join(' | '));}
  catch(err){toast('فهرست مهارت‌ها دریافت نشد: '+err.message);}
}

window.addEventListener('load',async()=>{
  const savedTheme=localStorage.getItem('asha-theme')||'orange';setTheme(savedTheme);setMode(localStorage.getItem('asha-mode')||'light');updateSideWidth();
  try{const wa=window.Eitaa?.WebApp;if(wa){wa.ready();wa.expand();wa.setHeaderColor('#FF6A3D');wa.setBackgroundColor('#FBF6F1');if(wa.disableVerticalSwipes)wa.disableVerticalSwipes();wa.BackButton.onClick(goHome);}}catch(_){}
  await Promise.all([loadCapabilities(),loadModels()]);
});


function escapeHTML(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function openWorkbench(tab='history'){
  workbenchTab=tab;
  closePanel();closeAvatarMenu();closeAssistMenu();closeThemeMenu();closePricing();closeAuth();
  const bd=document.getElementById('workbench-backdrop');bd.classList.remove('hidden');
  requestAnimationFrame(()=>bd.classList.add('open'));
  document.querySelectorAll('[data-wb-tab]').forEach(b=>b.classList.toggle('active',b.dataset.wbTab===tab));
  const titles={history:'تاریخچه گفتگوها',memory:'حافظه زنده',knowledge:'دانش و اسناد',skills:'مهارت‌های مستقل',agents:'عامل‌ها و گردش‌کار',status:'وضعیت سامانه'};
  document.getElementById('workbench-title').textContent=titles[tab]||'میزکار آشا';
  renderWorkbench(tab).catch(err=>{document.getElementById('workbench-content').innerHTML=`<div class="wb-empty">بارگذاری ناموفق بود: ${escapeHTML(err.message)}</div>`;});
}
function closeWorkbench(){const bd=document.getElementById('workbench-backdrop');if(!bd)return;bd.classList.remove('open');setTimeout(()=>bd.classList.add('hidden'),220);}
async function renderWorkbench(tab){
  const box=document.getElementById('workbench-content');box.innerHTML='<div class="wb-empty">در حال دریافت اطلاعات…</div>';
  if(tab==='history')return renderWorkbenchHistory(box);
  if(tab==='memory')return renderWorkbenchMemory(box);
  if(tab==='knowledge')return renderWorkbenchKnowledge(box);
  if(tab==='skills')return renderWorkbenchSkills(box);
  if(tab==='agents')return renderWorkbenchAgents(box);
  if(tab==='status')return renderWorkbenchStatus(box);
}
async function renderWorkbenchHistory(box){
  const data=await apiFetch('/api/v1/conversations');const rows=data.items||[];
  box.innerHTML=rows.length?'<div class="wb-list">'+rows.map(x=>`<div class="wb-entry"><button class="wb-entry-main" data-open-conversation="${escapeHTML(x.id)}"><div class="wb-entry-title">${escapeHTML(x.title||'گفتگوی جدید')}</div><div class="wb-entry-meta">${escapeHTML(x.category)} · ${escapeHTML((x.updated_at||'').replace('T',' ').slice(0,16))}</div></button><button class="wb-icon-btn" data-rename-conversation="${escapeHTML(x.id)}">تغییر نام</button><button class="wb-icon-btn danger" data-archive-conversation="${escapeHTML(x.id)}">بایگانی</button></div>`).join('')+'</div>':'<div class="wb-empty">هنوز گفتگویی ثبت نشده است.</div>';
  box.querySelectorAll('[data-open-conversation]').forEach(b=>b.onclick=()=>openSavedConversation(b.dataset.openConversation));
  box.querySelectorAll('[data-rename-conversation]').forEach(b=>b.onclick=async()=>{const name=prompt('عنوان جدید گفتگو را وارد کنید:');if(!name?.trim())return;try{await apiFetch(`/api/v1/conversations/${b.dataset.renameConversation}`,{method:'PATCH',body:JSON.stringify({title:name.trim()})});renderWorkbenchHistory(box);}catch(e){toast(e.message);}});
  box.querySelectorAll('[data-archive-conversation]').forEach(b=>b.onclick=async()=>{if(!confirm('این گفتگو بایگانی شود؟'))return;try{await apiFetch(`/api/v1/conversations/${b.dataset.archiveConversation}`,{method:'DELETE'});if(conversationId===b.dataset.archiveConversation)goHome();renderWorkbenchHistory(box);}catch(e){toast(e.message);}});
}
async function openSavedConversation(id){
  try{const data=await apiFetch(`/api/v1/conversations/${id}/messages`);conversationId=id;history=[];const box=document.getElementById('messages');box.innerHTML='';(data.items||[]).forEach(m=>{if(m.role==='user'||m.role==='assistant'){addMsg(m.content,m.role==='user'?'user':'bot');history.push({role:m.role,content:m.content});}});showChatUI();closeWorkbench();scrollBottom();}
  catch(err){toast('گفتگو بارگذاری نشد: '+err.message);}
}
async function renderWorkbenchMemory(box){
  const data=await apiFetch('/api/v1/memories');const items=data.items||[];
  box.innerHTML=`<form class="wb-form" id="memory-form"><input class="wb-input" name="content" maxlength="5000" placeholder="یک نکته برای حافظه بلندمدت آشا…" required><button class="wb-primary">ذخیره حافظه</button></form><p class="wb-muted">حافظه فقط برای نشست شماست. هر مورد را هر زمان می‌توانید حذف کنید.</p>`+(items.length?'<div class="wb-list" style="margin-top:12px">'+items.map(m=>`<div class="wb-entry"><div class="wb-entry-main"><div class="wb-entry-title">${escapeHTML(m.content)}</div><div class="wb-entry-meta">${escapeHTML(m.kind)} · ${escapeHTML((m.updated_at||m.created_at||'').slice(0,10))}</div></div><button class="wb-icon-btn danger" data-delete-memory="${escapeHTML(m.id)}">حذف</button></div>`).join('')+'</div>':'<div class="wb-empty">حافظه‌ای ثبت نشده است.</div>');
  box.querySelector('#memory-form').onsubmit=async e=>{e.preventDefault();const content=new FormData(e.target).get('content').toString().trim();if(!content)return;try{await apiFetch('/api/v1/memories',{method:'POST',body:JSON.stringify({content,kind:'general'})});renderWorkbenchMemory(box);toast('حافظه ذخیره شد.');}catch(err){toast(err.message);}};
  box.querySelectorAll('[data-delete-memory]').forEach(b=>b.onclick=async()=>{try{await apiFetch(`/api/v1/memories/${b.dataset.deleteMemory}`,{method:'DELETE'});renderWorkbenchMemory(box);toast('حافظه حذف شد.');}catch(e){toast(e.message);}});
}
async function renderWorkbenchKnowledge(box){
  const data=await apiFetch('/api/v1/knowledge/documents');const items=data.items||[];
  box.innerHTML=`<form class="wb-form" id="knowledge-upload-form"><input class="wb-input" type="file" name="file" accept=".txt,.md,.csv,.json,.pdf,.docx,.xlsx" required><button class="wb-primary">افزودن به دانش</button></form><form class="wb-form" id="knowledge-search-form"><input class="wb-input" name="q" placeholder="جست‌وجو در اسناد بارگذاری‌شده…" required><button class="wb-primary">جست‌وجو</button></form><div id="knowledge-results"></div><div class="wb-muted" style="margin:12px 0 8px">فایل‌های پشتیبانی‌شده: TXT، MD، CSV، JSON، PDF، DOCX، XLSX · حداکثر ۱۵ مگابایت</div>`+(items.length?'<div class="wb-list">'+items.map(d=>`<div class="wb-entry"><div class="wb-entry-main"><div class="wb-entry-title">${escapeHTML(d.original_name)}</div><div class="wb-entry-meta">${escapeHTML(d.extension)} · ${Number(d.characters_indexed).toLocaleString('fa-IR')} نویسه</div></div><button class="wb-icon-btn danger" data-delete-document="${escapeHTML(d.id)}">حذف</button></div>`).join('')+'</div>':'<div class="wb-empty">هنوز سندی به دانش محلی اضافه نشده است.</div>');
  box.querySelector('#knowledge-upload-form').onsubmit=async e=>{e.preventDefault();const file=e.target.elements.file.files[0];if(!file)return;try{await uploadKnowledgeFile(file);renderWorkbenchKnowledge(box);}catch(err){toast(err.message);}};
  box.querySelector('#knowledge-search-form').onsubmit=async e=>{e.preventDefault();const q=new FormData(e.target).get('q').toString();try{const result=await apiFetch('/api/v1/knowledge/search?q='+encodeURIComponent(q));const target=box.querySelector('#knowledge-results');target.innerHTML=(result.items||[]).length?result.items.map(x=>`<div class="wb-card"><h3>${escapeHTML(x.filename)}</h3><p>${escapeHTML(x.excerpt)}</p></div>`).join(''):'<div class="wb-empty">نتیجه‌ای پیدا نشد.</div>';}catch(err){toast(err.message);}};
  box.querySelectorAll('[data-delete-document]').forEach(b=>b.onclick=async()=>{try{await apiFetch(`/api/v1/knowledge/documents/${b.dataset.deleteDocument}`,{method:'DELETE'});renderWorkbenchKnowledge(box);toast('سند حذف شد.');}catch(e){toast(e.message);}});
}
async function uploadKnowledgeFile(file){
  if(!file)return;const form=new FormData();form.append('file',file);
  try{const data=await apiFetch('/api/v1/knowledge/documents',{method:'POST',body:form});toast(`سند «${data.filename}» به دانش محلی افزوده شد.`);}
  catch(err){toast('بارگذاری سند ناموفق بود: '+err.message);throw err;}
}
async function renderWorkbenchSkills(box){
  const data=await apiFetch('/api/v1/skills');const items=data.items||[];
  box.innerHTML='<div class="wb-list">'+items.map(s=>`<div class="wb-card"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><h3>${escapeHTML(s.name)}</h3><span class="wb-status">${s.status==='ready'?'فعال':'غیرفعال'}</span></div><p>${escapeHTML(s.description)}</p><p class="wb-muted">مجوز: ${escapeHTML(s.scope)}</p>${s.id==='calculator'?'<form class="wb-form" data-skill-form="calculator"><input class="wb-input" name="expression" placeholder="مثلاً (12 + 8) * 3" required><button class="wb-primary">محاسبه</button></form>':''}${s.id==='text_stats'?'<form class="wb-form" data-skill-form="text_stats"><input class="wb-input" name="text" placeholder="متن برای تحلیل…" required><button class="wb-primary">تحلیل</button></form>':''}${s.id==='json_validate'?'<form class="wb-form" data-skill-form="json_validate"><input class="wb-input" name="text" placeholder="JSON برای اعتبارسنجی…" required><button class="wb-primary">اعتبارسنجی</button></form>':''}</div>`).join('')+'</div><div id="skill-result"></div>';
  box.querySelectorAll('[data-skill-form]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();const skill=form.dataset.skillForm;const key=skill==='calculator'?'expression':'text';const value=new FormData(form).get(key).toString();try{const result=await apiFetch(`/api/v1/skills/${skill}/run`,{method:'POST',body:JSON.stringify({args:{[key]:value}})});box.querySelector('#skill-result').innerHTML=`<div class="wb-result">${escapeHTML(JSON.stringify(result.result,null,2))}</div>`;}catch(err){toast(err.message);}});
}

async function renderWorkbenchAgents(box){
  const data=await apiFetch('/api/v1/agents/plans');const plans=data.items||[];
  const stateLabel={pending_approval:'در انتظار تأیید',approved:'تأییدشده',running:'در حال اجرا',completed:'تکمیل‌شده',failed:'ناموفق',cancelled:'لغوشده'};
  box.innerHTML=`<div class="wb-card"><h3>ساخت گردش‌کار امن</h3><p>هر برنامه فقط از مهارت‌های داخلی مجاز استفاده می‌کند. ابتدا برنامه ثبت می‌شود، سپس باید آن را تأیید کنید تا اجرا شود. در این نسخه عامل‌ها کد دلخواه یا اقدام بیرونی اجرا نمی‌کنند.</p></div><form id="agent-plan-form"><div class="wb-form"><input class="wb-input" name="objective" placeholder="هدف گردش‌کار را بنویسید…" maxlength="2000" required></div><textarea class="wb-input" name="steps" rows="6" style="width:100%;font-family:monospace;direction:ltr;text-align:left" required>[{"name":"محاسبه","skill_id":"calculator","args":{"expression":"12 * 8"}}]</textarea><div class="wb-form" style="margin-top:10px"><button class="wb-primary">ثبت برنامه برای تأیید</button><span class="wb-muted">حداکثر ۱۰ گام</span></div></form><div style="font-size:13px;font-weight:700;margin:18px 0 9px">برنامه‌های اخیر</div>`+(plans.length?'<div class="wb-list">'+plans.map(p=>`<div class="wb-card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3>${escapeHTML(p.objective)}</h3><span class="wb-status">${stateLabel[p.status]||escapeHTML(p.status)}</span></div><p>${(p.steps||[]).length} گام · ${escapeHTML((p.created_at||'').slice(0,16).replace('T',' '))}</p><div class="wb-form" style="margin-top:8px">${p.status==='pending_approval'?`<button class="wb-primary" data-agent-approve="${escapeHTML(p.id)}">تأیید</button>`:''}${p.status==='approved'?`<button class="wb-primary" data-agent-execute="${escapeHTML(p.id)}">اجرای برنامه</button>`:''}${['pending_approval','approved'].includes(p.status)?`<button class="wb-icon-btn danger" data-agent-cancel="${escapeHTML(p.id)}">لغو</button>`:''}</div>${(p.results||[]).length?`<div class="wb-result">${escapeHTML(JSON.stringify(p.results,null,2))}</div>`:''}</div>`).join('')+'</div>':'<div class="wb-empty">هنوز برنامه‌ای ثبت نشده است.</div>');
  box.querySelector('#agent-plan-form').onsubmit=async e=>{e.preventDefault();const form=new FormData(e.target);let steps;try{steps=JSON.parse(form.get('steps').toString());if(!Array.isArray(steps))throw new Error('گام‌ها باید آرایه JSON باشند');}catch(err){toast('ساختار گام‌ها معتبر نیست: '+err.message);return;}try{await apiFetch('/api/v1/agents/plans',{method:'POST',body:JSON.stringify({objective:form.get('objective').toString(),steps})});toast('برنامه ثبت شد؛ برای اجرا آن را تأیید کنید.');renderWorkbenchAgents(box);}catch(err){toast(err.message);}};
  box.querySelectorAll('[data-agent-approve]').forEach(b=>b.onclick=async()=>{try{await apiFetch(`/api/v1/agents/plans/${b.dataset.agentApprove}/approve`,{method:'POST'});renderWorkbenchAgents(box);}catch(e){toast(e.message);}});
  box.querySelectorAll('[data-agent-execute]').forEach(b=>b.onclick=async()=>{if(!confirm('گام‌های این برنامه اجرا شوند؟'))return;try{const result=await apiFetch(`/api/v1/agents/plans/${b.dataset.agentExecute}/execute`,{method:'POST'});toast(result.status==='completed'?'گردش‌کار تکمیل شد.':'گردش‌کار با خطا متوقف شد.');renderWorkbenchAgents(box);}catch(e){toast(e.message);}});
  box.querySelectorAll('[data-agent-cancel]').forEach(b=>b.onclick=async()=>{try{await apiFetch(`/api/v1/agents/plans/${b.dataset.agentCancel}`,{method:'DELETE'});renderWorkbenchAgents(box);}catch(e){toast(e.message);}});
}

async function renderWorkbenchStatus(box){
  const [health,caps,engines,resources]=await Promise.all([apiFetch('/api/v1/health'),apiFetch('/api/v1/capabilities'),apiFetch('/api/v1/engines'),apiFetch('/api/v1/system/resources')]);
  const rows=Object.entries(caps).map(([k,v])=>`<div class="wb-entry"><div class="wb-entry-main"><div class="wb-entry-title">${escapeHTML(k)}</div><div class="wb-entry-meta">${escapeHTML(v.reason||'وضعیت از Backend تأیید شده است')}</div></div><span class="wb-status">${v.available?'فعال':'غیرفعال'}</span></div>`).join('');
  box.innerHTML=`<div class="wb-card"><h3>هسته ASHA Web · نسخه ${escapeHTML(health.version)}</h3><p>وضعیت: ${escapeHTML(health.status)} · پایگاه داده: ${escapeHTML(health.database)} · موتور فعال: ${escapeHTML(health.engine)}</p><p>سیاست مسیریابی: ${escapeHTML(engines.policy||'local-first')}</p><p>پروفایل منابع: ${escapeHTML(resources.profile)} · CPU: ${resources.cpu_cores} · RAM آزاد: ${resources.available_memory_mb??'نامشخص'} MB · زمینه گفتگو: ${resources.context_message_limit} پیام</p></div><h3 style="font-size:13px;margin:12px 0">موتورهای ثبت‌شده</h3>`+(engines.items||[]).map(x=>`<div class="wb-entry"><div class="wb-entry-main"><div class="wb-entry-title">${escapeHTML(x.label)}</div><div class="wb-entry-meta">${escapeHTML(x.provider_type)} · ${x.local?'محلی':'قابل اتصال'}</div></div><span class="wb-status">${x.configured?'پیکربندی‌شده':'نیازمند تنظیم'}</span></div>`).join('')+`<h3 style="font-size:13px;margin:16px 0 8px">قابلیت‌ها</h3><div class="wb-list">${rows}</div><div class="wb-form" style="margin-top:14px"><button class="wb-primary" id="export-data">خروجی گرفتن از داده‌ها</button><button class="wb-icon-btn danger" id="delete-data">حذف کامل داده‌های من</button></div>`;
  box.querySelector('#export-data').onclick=downloadAccountExport;
  box.querySelector('#delete-data').onclick=deleteAllAccountData;
}
async function downloadAccountExport(){try{const data=await apiFetch('/api/v1/account/export');const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='asha-account-export.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1200);toast('خروجی داده‌ها آماده شد.');}catch(e){toast(e.message);}}
async function deleteAllAccountData(){if(!confirm('تمام گفتگوها، حافظه‌ها و اسناد این نشست برای همیشه حذف شوند؟'))return;if(!confirm('این عملیات برگشت‌پذیر نیست. ادامه می‌دهید؟'))return;try{await apiFetch('/api/v1/account/data',{method:'DELETE',headers:{'X-ASHA-Confirm-Delete':'DELETE-MY-DATA'}});conversationId=null;history=[];goHome();openWorkbench('status');toast('داده‌های این نشست حذف شدند.');}catch(e){toast(e.message);}}

function pickModel(id){
  const model=configuredModels.find(x=>x.id===id);
  if(!model){toast('این موتور در فهرست سرور وجود ندارد.');return;}
  selectedEngineId=model.id;document.getElementById('model-label').textContent=model.label;
  document.getElementById('model-menu').classList.add('hidden');
  toast(model.id==='offline-core'?'هسته محلی آشا انتخاب شد.':`موتور ${model.label} انتخاب شد.`);
}
async function loadModels(){
  try{
    const result=await apiFetch('/api/v1/models');configuredModels=result.items||[];selectedEngineId=result.active||'offline-core';
    const menu=document.getElementById('model-menu');menu.innerHTML='';
    configuredModels.forEach(model=>{const b=document.createElement('button');b.type='button';b.textContent=model.label+(model.id==='offline-core'?' · ابزارهای محلی':'');b.disabled=!model.available;b.onclick=()=>pickModel(model.id);menu.appendChild(b);});
    const active=configuredModels.find(x=>x.id===selectedEngineId)||configuredModels[0];if(active)document.getElementById('model-label').textContent=active.label;
  }catch(err){console.warn(err);}
}
function showConversationHistory(){openWorkbench('history');}
function showMemories(){openWorkbench('memory');}
function showSkills(){openWorkbench('skills');}

document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeWorkbench();closeAllOverlays();}});

document.addEventListener('click',e=>{
  const menu=document.getElementById('model-menu'),chip=document.getElementById('model-chip');
  if(menu&&!menu.classList.contains('hidden')&&!menu.contains(e.target)&&chip&&!chip.contains(e.target))menu.classList.add('hidden');
  const av=document.getElementById('avatar-menu'),avBtn=document.getElementById('avatar-btn');
  if(av?.classList.contains('open')&&!av.contains(e.target)&&avBtn&&!avBtn.contains(e.target))closeAvatarMenu();
  const assist=document.getElementById('assist-menu');if(assist?.classList.contains('open')&&!assist.contains(e.target)&&!e.target.closest('.t-tool')&&!e.target.closest('.fpill'))closeAssistMenu();
  const theme=document.getElementById('theme-menu');if(theme?.classList.contains('open')&&!theme.contains(e.target)&&!e.target.closest('.rail-ico')&&!e.target.closest('.side-item'))closeThemeMenu();
  if(e.target.id==='pricing-backdrop')closePricing();if(e.target.id==='auth-backdrop')closeAuth();
});
