// KS Pay — own-brand SMS-verified payment gateway (no external dependencies)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000;
const SITE_URL=(process.env.SITE_URL||`http://localhost:${PORT}`).replace(/\/$/,'');
const ADMIN_PASS=process.env.ADMIN_PASS||'';
const DB_FILE=path.join(__dirname,'data','db.json');
fs.mkdirSync(path.dirname(DB_FILE),{recursive:true});
const DEFAULT_SETTINGS={siteName:'KS Pay',tagline:'নিজের নামে Auto Payment Gateway',logoText:'KS Pay',support:'সাপোর্ট',maintenance:false,checkout:{epsOn:true,expiryMinutes:15,cancelText:'বাতিল করে মার্চেন্টে ফিরে যান'},methods:{nagad:{label:'Nagad Personal',on:true,number:''},rocket:{label:'Rocket Personal',on:true,number:''},bkash:{label:'bKash Live Payment',on:true,number:''},upay:{label:'Upay Personal',on:true,number:''},eps:{label:'EPS Live Payment',on:true,number:''}}};
let db={merchants:[],payments:[],sms:[],sessions:{},adminSessions:{},settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS))};
try{db=Object.assign(db,JSON.parse(fs.readFileSync(DB_FILE,'utf8')));}catch(e){}
db.settings=Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),db.settings||{});
db.settings.checkout=Object.assign({},DEFAULT_SETTINGS.checkout,(db.settings||{}).checkout||{});
const _sm=(db.settings||{}).methods||{};db.settings.methods={};Object.keys(DEFAULT_SETTINGS.methods).forEach(k=>db.settings.methods[k]=Object.assign({},DEFAULT_SETTINGS.methods[k],_sm[k]||{}));
function settings(){return db.settings;}
function logoHtml(){const t=esc(settings().logoText||settings().siteName||'KS Pay');return t.replace(/Pay$/i,'<b>Pay</b>');}
let saveTimer=null;
function save(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{const tmp=DB_FILE+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db,null,2));fs.renameSync(tmp,DB_FILE);},30);}
function saveNow(){const tmp=DB_FILE+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db,null,2));fs.renameSync(tmp,DB_FILE);}
const uid=p=>p+crypto.randomBytes(9).toString('hex');
const token=()=>crypto.randomBytes(32).toString('hex');
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPass(p){const salt=crypto.randomBytes(16).toString('hex');return{salt,hash:crypto.scryptSync(p,salt,64).toString('hex')};}
function checkPass(p,m){try{return crypto.timingSafeEqual(Buffer.from(crypto.scryptSync(p,m.salt,64).toString('hex')),Buffer.from(m.passHash));}catch(e){return false;}}
function safeEq(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function json(res,code,obj){const b=JSON.stringify(obj);res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(b);}
function html(res,code,body){res.writeHead(code,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(body);}
function readBody(req){return new Promise(r=>{let d='';req.on('data',c=>{d+=c;if(d.length>1e6)req.destroy();});req.on('end',()=>{try{r(JSON.parse(d||'{}'));}catch(e){r({});}});});}
function cookies(req){const o={};(req.headers.cookie||'').split(';').forEach(p=>{const i=p.indexOf('=');if(i>0)o[p.slice(0,i).trim()]=decodeURIComponent(p.slice(i+1).trim());});return o;}
function merchantFromReq(req){const t=cookies(req).kspay_session;if(!t||!db.sessions[t])return null;if(db.sessions[t].exp<Date.now()){delete db.sessions[t];save();return null;}return db.merchants.find(m=>m.id===db.sessions[t].merchantId)||null;}
function isAdmin(req){const t=cookies(req).kspay_admin;return !!(t&&db.adminSessions[t]&&db.adminSessions[t]>Date.now());}
function apiMerchant(req){const a=req.headers.authorization||'';const key=a.startsWith('Bearer ')?a.slice(7).trim():'';if(!key)return null;const h=sha(key);for(const m of db.merchants){if(m.disabled)continue;const k=(m.apiKeys||[]).find(k=>!k.revoked&&safeEq(k.hash,h));if(k){k.lastUsed=Date.now();save();return m;}}return null;}
const METHODS=['nagad','rocket','bkash','upay'];
const METHOD_META={nagad:{name:'Nagad Personal',color:'#f6921e',short:'নগদ'},rocket:{name:'Rocket Personal',color:'#8c3494',short:'রকেট'},bkash:{name:'bKash Live Payment',color:'#e2136e',short:'bKash'},upay:{name:'Upay Personal',color:'#00a651',short:'Upay'}};
function defaultMethods(){const o={};METHODS.forEach(k=>o[k]={number:'',on:true});return o;}
function publicMerchant(m){return{id:m.id,name:m.name,store:m.store,email:m.email,balance:m.balance||0,methods:m.methods,webhookUrl:m.webhookUrl||'',webhookSecret:m.webhookSecret,disabled:!!m.disabled,apiKeys:(m.apiKeys||[]).map(k=>({id:k.id,prefix:k.prefix,created:k.created,revoked:!!k.revoked,lastUsed:k.lastUsed||null})),created:m.created};}
async function sendWebhook(p){const m=db.merchants.find(x=>x.id===p.merchantId);const url=p.webhookUrl||(m&&m.webhookUrl);if(!url)return;const payload={event:'payment.completed',payment_id:p.id,order_id:p.orderId,amount:p.amount,currency:'BDT',status:p.status,trx_id:p.trxid||null,payment_method:p.method||null,sender_number:p.sender||null,completed_at:p.completedAt||null};const body=JSON.stringify(payload);const sig='sha256='+crypto.createHmac('sha256',(m&&m.webhookSecret)||'').update(body).digest('hex');const rec={at:Date.now(),url,status:null,error:null};try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-KSPay-Signature':sig},body,signal:AbortSignal.timeout(10000)});rec.status=r.status;}catch(e){rec.error=String(e.message||e);}p.webhookDeliveries=p.webhookDeliveries||[];p.webhookDeliveries.push(rec);save();}
function completePayment(p,via){if(p.status==='completed')return false;p.status='completed';p.completedAt=Date.now();p.completedVia=via;const m=db.merchants.find(x=>x.id===p.merchantId);if(m)m.balance=(m.balance||0)+p.amount;save();sendWebhook(p);return true;}
function parseSms(text){const t=String(text||'');const low=t.toLowerCase();if(/otp|verification code|one time|sent to|send money to|payment sent/.test(low)&&!/received|credited|deposit/.test(low))return null;let provider=null;if(/bkash|বিকাশ/.test(low))provider='bkash';else if(/nagad|নগদ/.test(low))provider='nagad';else if(/rocket|রকেট|dbbl/.test(low))provider='rocket';else if(/upay|উপায়/.test(low))provider='upay';const amt=t.match(/(?:Tk|BDT|৳|amount)[:\s]*([0-9,]+(?:\.[0-9]{1,2})?)/i)||t.match(/([0-9,]+(?:\.[0-9]{1,2})?)\s*(?:Tk|BDT|টাকা)/i);const trx=t.match(/(?:TrxID|TxnID|Transaction ID|Trx ID)[:\s]*([A-Za-z0-9]{6,20})/i);const sender=t.match(/(?:from|sender|Sender)[:\s]*(?:\+?880)?(01[3-9]\d{8})/i)||t.match(/\b(01[3-9]\d{8})\b/);if(!amt||!trx)return null;return{provider,amount:parseFloat(amt[1].replace(/,/g,'')),trxid:trx[1].toUpperCase(),sender:sender?sender[1]:null};}
function tryMatchSms(s){const p=db.payments.find(p=>p.merchantId===s.merchantId&&p.status==='pending'&&p.trxid&&p.trxid===s.trxid);if(!p)return null;if(Number(p.amount)!==Number(s.amount))return null;if(p.sender&&s.sender&&p.sender!==s.sender)return null;s.matchedPaymentId=p.id;if(!p.method&&s.provider)p.method=s.provider;completePayment(p,'sms');return p;}
function layout(title,body){return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ${esc(settings().siteName)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#07122b;color:#eef2ff}a{color:#f5c542;text-decoration:none}
.wrap{max-width:1080px;margin:auto;padding:20px}.nav{display:flex;justify-content:space-between;align-items:center;padding:14px 20px;background:#0a1a3d;border-bottom:2px solid #f5c542}
.logo{font-size:26px;font-weight:900;color:#fff}.logo b{color:#f5c542}.btn{display:inline-block;background:linear-gradient(135deg,#f5c542,#e8930c);color:#07122b;font-weight:800;border:0;border-radius:10px;padding:12px 20px;cursor:pointer}
.btn2{background:#13265a;color:#fff;border:1px solid #35509c}.card{background:#0d1f47;border:1px solid #233c7d;border-radius:16px;padding:20px;margin:14px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px}input,select{width:100%;padding:12px;border-radius:10px;border:1px solid #35509c;background:#07122b;color:#fff;margin:6px 0 12px}
label{font-size:14px;color:#b9c6ee}.muted{color:#9fb0dd}.big{font-size:42px;line-height:1.15}table{width:100%;border-collapse:collapse}td,th{padding:9px;border-bottom:1px solid #233c7d;text-align:left;font-size:14px}
code{background:#07122b;padding:2px 6px;border-radius:6px;word-break:break-all}.tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch}.tablewrap table{min-width:520px}.mlogoimg{height:34px;max-width:120px;object-fit:contain;background:#fff;border-radius:8px;padding:3px 8px}.methodhead{display:flex;align-items:center;gap:10px;margin-top:10px}.methodhead img{height:30px;max-width:100px;object-fit:contain;background:#fff;border-radius:8px;padding:2px 6px}.methodrow{display:flex;align-items:center;gap:10px;margin:4px 0 14px}.methodrow label{display:flex;align-items:center;gap:6px;margin:0;cursor:pointer}.methodrow input[type=checkbox]{width:auto;margin:0}.ok{color:#3ddc84}.bad{color:#ff6b6b}.warn{color:#f5c542}
</style></head><body><div class="nav"><a class="logo" href="/">${logoHtml()}</a><div><a href="/#features">Features</a> &nbsp; <a href="/#pricing">Pricing</a> &nbsp; <a href="/login">Login</a> &nbsp; <a class="btn" href="/register">Register Free</a></div></div>${body}</body></html>`;}
function landing(){return layout('Free Auto Payment Gateway',`<div class="wrap">
<div style="text-align:center;padding:56px 0 30px"><div class="big"><b>${esc(settings().logoText||settings().siteName)}</b></div>
<h1>${esc(settings().tagline)}</h1><p class="muted">bKash • Nagad • Rocket • Upay — customer Send Money করবে, SMS আসলেই payment auto verify, আপনার site-এ webhook যাবে।</p>
<p style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">${['nagad','rocket','bkash','upay'].filter(k=>settings().methods[k].on).map(k=>`<img class="mlogoimg" src="/${k}.png" alt="${k}">`).join('')}</p><p><a class="btn" href="/register">Free Account খুলুন</a> <a class="btn btn2" href="/login">Merchant Login</a></p></div>
<div id="features" class="grid">
<div class="card"><h3>⚡ Auto Verification</h3><p class="muted">TrxID + amount + sender match হলেই payment completed, duplicate TrxID একবারই credit।</p></div>
<div class="card"><h3>🔌 API + Webhook</h3><p class="muted">REST API দিয়ে payment create, hosted checkout, HMAC-signed webhook — যেকোনো website-এ লাগানো যায়।</p></div>
<div class="card"><h3>📱 নিজের নম্বরেই টাকা</h3><p class="muted">টাকা সরাসরি আপনার bKash/Nagad নম্বরে, মাঝখানে কেউ টাকা ধরে না।</p></div>
<div class="card"><h3>🧾 Dashboard</h3><p class="muted">Balance, transactions, API key, payment method on/off — সব admin থেকে control।</p></div></div>
<div id="pricing" class="card" style="text-align:center"><h2>Pricing</h2><div class="big">৳0</div><p class="muted">Free — কোনো setup fee নাই, percentage cut নাই।</p><a class="btn" href="/register">এখনই শুরু করুন</a></div>
<p class="muted" style="text-align:center">KS Pay একটি SMS-verification system; এটি licensed bank/payment gateway নয়। Personal MFS নম্বরে commercial collection-এর ঝুঁকি merchant-এর।</p></div>`);}
function authPage(mode){const reg=mode==='register';return layout(reg?'Register':'Login',`<div class="wrap" style="max-width:460px"><div class="card"><h2>${reg?'Merchant Register':'Merchant Login'}</h2>
${reg?'<label>Your Name</label><input id="name"><label>Store Name</label><input id="store" placeholder="FIRE DIAMOND BD">':''}
<label>Email</label><input id="email" type="email"><label>Password</label><input id="pass" type="password">
<button class="btn" style="width:100%" onclick="go()">${reg?'Register':'Login'}</button><p id="msg"></p>
<p class="muted">${reg?'Account আছে? <a href="/login">Login</a>':'Account নাই? <a href="/register">Register</a>'}</p></div></div>
<script>async function go(){const b={email:email.value,password:pass.value};${reg?"b.name=name.value;b.store=store.value;":''}
const r=await fetch('/api/auth/${mode}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();
if(r.ok){if(d.device_key)alert('আপনার SMS Device Key (একবারই দেখাবে, save করুন): '+d.device_key);location.href='/dashboard';}else msg.innerHTML='<span class=bad>'+d.error+'</span>';}</script>`);}
function dashboardPage(){return layout('Dashboard',`<div class="wrap"><h2>Merchant Dashboard</h2><div id="app" class="muted">লোড হচ্ছে…</div></div>
<script>
let M=null;
async function load(){const r=await fetch('/api/dashboard');if(!r.ok){location.href='/login';return;}const d=await r.json();M=d.merchant;render(d);}
function render(d){const m=d.merchant;app.innerHTML=\`
<div class="grid"><div class="card"><div class="muted">Balance (verified)</div><div class="big">৳\${m.balance}</div><div>\${m.store} • \${m.email}</div></div>
<div class="card"><div class="muted">Payments</div><div class="big">\${d.payments.length}</div><div class="ok">Completed: \${d.payments.filter(p=>p.status==='completed').length}</div></div></div>
<div class="card"><h3>Payment Methods (নিজের নম্বর)</h3>\${Object.keys(m.methods).map(k=>\`<div class="methodhead"><img src="/\${k}.png" alt="\${k}"><label style="text-transform:capitalize;font-weight:700;margin:0">\${k}</label></div><input id="num_\${k}" value="\${m.methods[k].number||''}" placeholder="01XXXXXXXXX"><div class="methodrow"><label><input type="checkbox" id="on_\${k}" \${m.methods[k].on?'checked':''}> On</label><span class="muted">\${k} চালু/বন্ধ</span></div>\`).join('')}
<button class="btn" onclick="saveMethods()">Save Methods</button></div>
<div class="card"><h3>API Keys</h3><div id="keys">\${m.apiKeys.map(k=>\`<p><code>\${k.prefix}…</code> \${k.revoked?'<span class=bad>revoked</span>':'<span class=ok>active</span>'} \${k.revoked?'':'<button class="btn btn2" onclick="revokeKey(\\''+k.id+'\\')">Revoke</button>'}</p>\`).join('')||'<p class=muted>কোনো key নাই</p>'}</div>
<button class="btn" onclick="newKey()">New API Key</button><p id="newkey"></p></div>
<div class="card"><h3>Webhook</h3><label>Webhook URL</label><input id="wh" value="\${m.webhookUrl||''}" placeholder="https://yoursite.com/kspay-webhook">
<label>Webhook Secret (signature verify-এর জন্য)</label><input value="\${m.webhookSecret}" readonly>
<button class="btn" onclick="saveWebhook()">Save Webhook</button></div>
<div class="card"><h3>SMS Device</h3><p class="muted">Android SMS app-এ এই server URL আর device key বসান। Key হারালে নতুন বানান (পুরনো বন্ধ হয়ে যাবে)।</p>
<button class="btn" onclick="regenDevice()">New Device Key</button><p id="devkey"></p></div>
<div class="card"><h3>Transactions</h3><div class="tablewrap"><table><tr><th>Payment</th><th>Order</th><th>Amount</th><th>Status</th><th>TrxID</th></tr>
\${d.payments.map(p=>\`<tr><td><code>\${p.id}</code></td><td>\${p.orderId||''}</td><td>৳\${p.amount}</td><td>\${p.status}</td><td>\${p.trxid||''}</td></tr>\`).join('')}</table></div></div>
<p><button class="btn btn2" onclick="logout()">Logout</button></p>\`;}
async function saveMethods(){const methods={};Object.keys(M.methods).forEach(k=>methods[k]={number:document.getElementById('num_'+k).value.trim(),on:document.getElementById('on_'+k).checked});
await fetch('/api/methods',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({methods})});alert('Saved');load();}
async function newKey(){const r=await fetch('/api/keys',{method:'POST'});const d=await r.json();newkey.innerHTML='নতুন API Key (একবারই দেখাবে): <code>'+d.api_key+'</code>';}
async function revokeKey(id){await fetch('/api/keys/'+id,{method:'DELETE'});load();}
async function saveWebhook(){await fetch('/api/webhook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({webhookUrl:wh.value.trim()})});alert('Saved');}
async function regenDevice(){const r=await fetch('/api/device-key/regen',{method:'POST'});const d=await r.json();devkey.innerHTML='Device Key: <code>'+d.device_key+'</code>';}
async function logout(){await fetch('/api/auth/logout',{method:'POST'});location.href='/';}
load();</script>`);}
function checkoutPage(p,m){const S=settings();const effNum=k=>((m.methods[k]&&m.methods[k].number)||S.methods[k].number||'');
const avail=METHODS.filter(k=>S.methods[k].on&&m.methods[k]&&m.methods[k].on&&effNum(k));
const order=['nagad','rocket','bkash'].concat(S.checkout.epsOn&&S.methods.eps.on?['eps']:[]).concat(avail.includes('upay')?['upay']:[]);
const LOGO={nagad:'<img class="brandlogo" src="/nagad.png" alt="Nagad">',rocket:'<img class="brandlogo" src="/rocket.png" alt="Rocket">',bkash:'<img class="brandlogo" src="/bkash.png" alt="bKash">',eps:'<span style="font-size:28px;font-weight:900"><span style="color:#009444">▮</span><span style="color:#ed1c24">EPS</span></span><div style="font-size:7px;letter-spacing:1px;color:#555">EASY PAYMENT SYSTEM</div>',upay:'<img class="brandlogo" src="/upay.png" alt="Upay">'};
const LABEL={nagad:S.methods.nagad.label,rocket:S.methods.rocket.label,bkash:S.methods.bkash.label,eps:S.methods.eps.label,upay:S.methods.upay.label};
const cards=order.map(k=>`<div class="mcard" data-m="${k}" onclick="sel('${k}')"><div class="mlogo">${LOGO[k]}</div><div class="mlabel">${LABEL[k]}</div></div>`).join('');
const initials=esc((m.store||'KS').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase());
return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.store)} — Payment</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#111}
.box{max-width:560px;margin:0 auto;padding:18px 16px 24px;min-height:100vh;display:flex;flex-direction:column}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.merchant{display:flex;gap:10px;align-items:flex-start;min-width:0}
.avatar{width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#07122b,#1d4ed8);color:#f5c542;font-weight:900;display:flex;align-items:center;justify-content:center;flex:none;border:2px solid #f5c542}
.mname{font-size:19px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.trxid{color:#8a8f98;font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px}
.count{color:#8a8f98;font-size:13px;margin-top:5px}
.amt{font-size:24px;font-weight:900;white-space:nowrap}.amt span{font-size:18px;color:#333}
.tabs{display:flex;gap:10px;margin:22px 0 16px}
.tab{padding:11px 18px;border:1.5px solid #d7dae0;border-radius:10px;font-weight:700;font-size:16px;color:#222;background:#fff;cursor:pointer}
.tab.on{border-color:#2563eb;color:#1d4ed8}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.mcard{border:1.5px solid #e3e5ea;border-radius:12px;cursor:pointer;background:#fff;overflow:hidden}
.mcard.sel{border-color:#2563eb;box-shadow:0 0 0 1px #2563eb}
.brandlogo{height:52px;max-width:82%;object-fit:contain}.mlogo{min-height:72px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px 6px}
.mlabel{border-top:1px solid #e3e5ea;text-align:center;padding:12px 4px;font-size:15px;color:#222}
.pay{width:100%;background:#d7e3f8;color:#5b6b8c;border:0;border-radius:12px;padding:18px;font-size:18px;font-weight:800;margin-top:22px;cursor:pointer}
.pay.ready{background:#2563eb;color:#fff}
.cancel{display:block;text-align:center;margin:16px 0 8px;color:#334155;text-decoration:underline;font-size:15px}
.foot{margin-top:auto;padding-top:36px;display:flex;justify-content:space-between;color:#8a8f98;font-size:15px}
.foot b{color:#1d4ed8}
input{width:100%;padding:12px;border:1px solid #ccc;border-radius:10px;margin:6px 0 12px}
.muted{color:#666;font-size:13px;text-align:center}.num{font-size:24px;font-weight:900;letter-spacing:1px;text-align:center}
.alert{display:none;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:10px;padding:12px;margin-top:14px;text-align:center;font-weight:700}
</style></head><body><div class="box">
<div class="head"><div class="merchant"><div class="avatar">${initials}</div><div>
<div class="mname">${esc(m.store)}</div><div class="trxid">Trx ID: ${esc(p.id)}</div>
<div class="count" id="timer"></div></div></div>
<div class="amt">${p.amount} BDT <span>⌄</span></div></div>
<div class="tabs"><div class="tab on" onclick="tabSel(this)">▦ সব পদ্ধতি</div><div class="tab" onclick="tabSel(this)">📱 মোবাইল ব্যাংকিং</div></div>
<div id="step1"><div class="grid">${cards}</div>
<div class="alert" id="alert"></div>
<button class="pay" id="paybtn" onclick="toStep2()">${p.amount} BDT পেমেন্ট করুন</button></div>
<div id="step2" style="display:none"><p id="inst"></p><p class="num" id="num"></p>
<button class="pay ready" style="background:#07122b" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('num').textContent);this.textContent='Copied ✅'">নম্বর Copy করুন</button>
<p>ঠিক <b>${p.amount} BDT</b> Send Money করে নিচে তথ্য দিন:</p>
<label>আপনার নম্বর (sender)</label><input id="sender" placeholder="01XXXXXXXXX">
<label>TrxID</label><input id="trxid" placeholder="ABC123XYZ">
<button class="pay ready" onclick="claim()">Verify Payment</button><p id="msg" class="muted"></p></div>
<a class="cancel" href="${esc(p.cancelUrl||'/')}">${esc(S.checkout.cancelText)}</a>
<div class="foot"><span>🎧 ${esc(S.support)}</span><span><b>文</b> বাংলা</span></div></div>
<script>let method=null;const NUMS=${JSON.stringify(Object.fromEntries(avail.map(k=>[k,effNum(k)])))};
const NAMES=${JSON.stringify(LABEL)};
function tabSel(el){document.querySelectorAll('.tab').forEach(e=>e.classList.toggle('on',e===el));}
function sel(k){method=k;document.querySelectorAll('.mcard').forEach(e=>e.classList.toggle('sel',e.dataset.m===k));
document.getElementById('paybtn').classList.add('ready');document.getElementById('alert').style.display='none';}
function toStep2(){const a=document.getElementById('alert');
if(!method){a.textContent='আগে payment method বেছে নিন';a.style.display='block';return;}
if(method==='eps'){a.textContent='EPS এখনও চালু হয়নি, অন্য পদ্ধতিতে পেমেন্ট করুন';a.style.display='block';return;}
if(!NUMS[method]){a.textContent='এই পদ্ধতি এখনও চালু হয়নি, অন্য পদ্ধতিতে পেমেন্ট করুন';a.style.display='block';return;}
step1.style.display='none';step2.style.display='block';
inst.textContent=NAMES[method]+' নম্বরে Send Money করুন:';num.textContent=NUMS[method];}
async function claim(){msg.textContent='যাচাই হচ্ছে…';const r=await fetch('/api/payments/${p.id}/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,sender:sender.value.trim(),trxid:trxid.value.trim()})});
const d=await r.json();msg.textContent=d.message||d.error||'';poll();}
async function poll(){const r=await fetch('/api/payments/${p.id}/status');const d=await r.json();
if(d.status==='completed'){document.querySelector('.box').innerHTML='<h2 style="color:green;text-align:center;margin-top:80px">✅ Payment Successful</h2><p class=muted>Merchant-এ ফিরে যাচ্ছেন…</p>';
setTimeout(()=>{if(d.redirect_url)location.href=d.redirect_url;},1200);return;}
if(d.status==='expired'||d.status==='failed'){msg.textContent='Payment '+d.status;return;}setTimeout(poll,3000);}
function tick(){let left=Math.max(0,Math.floor((${p.expiresAt}-Date.now())/1000));
timer.textContent=Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s পর মেয়াদ শেষ হবে';}
tick();setInterval(tick,1000);
poll();</script></body></html>`;}
function maintenancePage(){return layout('Maintenance',`<div class="wrap" style="text-align:center;padding-top:80px"><div class="big">🛠️</div><h2>${esc(settings().siteName)} Maintenance</h2><p class="muted">সাময়িকভাবে বন্ধ আছে, একটু পরে আবার চেষ্টা করুন। ${esc(settings().support)}</p></div>`);}
function adminPage(){return layout('Admin',`<div class="wrap"><h2>${esc(settings().siteName)} Admin — সব Control</h2><div id="app">
<div class="card" style="max-width:420px"><label>Admin Password</label><input id="pass" type="password"><button class="btn" onclick="login()">Login</button><p id="msg"></p></div></div></div>
<style>.adminlogo{height:28px;max-width:90px;object-fit:contain;background:#fff;border-radius:6px;padding:2px 6px;vertical-align:middle}textarea{width:100%;padding:12px;border-radius:10px;border:1px solid #35509c;background:#07122b;color:#fff}</style>
<script>
let D=null;
const escH=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function login(){const r=await fetch('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pass.value})});
if(r.ok)load();else msg.innerHTML='<span class=bad>ভুল password / ADMIN_PASS set নাই</span>';}
async function load(){const r=await fetch('/api/admin/data');if(!r.ok)return;D=await r.json();render();}
function render(){const S=D.settings,ms=D.merchants,ps=D.payments;
const completed=ps.filter(p=>p.status==='completed');
app.innerHTML=
'<div class=grid><div class=card>Merchants<div class=big>'+ms.length+'</div></div><div class=card>Payments<div class=big>'+ps.length+'</div></div><div class=card>Completed<div class=big>'+completed.length+'</div></div><div class=card>Verified Amount<div class=big>৳'+completed.reduce((a,p)=>a+p.amount,0)+'</div></div><div class=card>Pending<div class=big>'+ps.filter(p=>p.status==="pending").length+'</div></div><div class=card>SMS<div class=big>'+D.smsCount+'</div></div></div>'

+'<div class=card><h3>⚙️ Site Settings</h3>'
+'<label>Site Name</label><input id=s_siteName value="'+escH(S.siteName)+'">'
+'<label>Tagline</label><input id=s_tagline value="'+escH(S.tagline)+'">'
+'<label>Logo Text</label><input id=s_logoText value="'+escH(S.logoText)+'">'
+'<label>Support Contact</label><input id=s_support value="'+escH(S.support)+'">'
+'<div class=methodrow><label><input type=checkbox id=s_maintenance '+(S.maintenance?'checked':'')+'> Maintenance Mode ON</label></div>'
+'<h3>Checkout Settings</h3>'
+'<div class=methodrow><label><input type=checkbox id=s_epsOn '+(S.checkout.epsOn?'checked':'')+'> EPS card দেখাও</label></div>'
+'<label>Expiry (minutes)</label><input id=s_expiry type=number min=1 max=120 value="'+S.checkout.expiryMinutes+'">'
+'<label>Cancel Text</label><input id=s_cancel value="'+escH(S.checkout.cancelText)+'">'
+'<button class=btn onclick="saveSettings()">Save Settings</button> <span id=setmsg></span></div>'

+'<div class=card><h3>💳 Payment Methods (global label / on-off / default number)</h3>'
+Object.keys(S.methods).map(k=>'<div class=methodhead>'+(k==='eps'?'<b style="color:#ed1c24">EPS</b>':'<img src="/'+k+'.png" alt="'+k+'">')+'<b style="text-transform:capitalize">'+k+'</b></div>'
+'<label>Label</label><input id=ml_'+k+' value="'+escH(S.methods[k].label)+'">'
+(k==='eps'?'':'<label>Default Number (merchant number না থাকলে)</label><input id=mn_'+k+' value="'+escH(S.methods[k].number||'')+'" placeholder="01XXXXXXXXX">')
+'<div class=methodrow><label><input type=checkbox id=mo_'+k+' '+(S.methods[k].on?'checked':'')+'> On</label></div>').join('')
+'<button class=btn onclick="saveSettings()">Save Methods</button></div>'

+'<div class=card><h3>🏪 Merchants</h3><div class=tablewrap><table><tr><th>Store</th><th>Email</th><th>Balance</th><th>Status</th><th>Action</th></tr>'
+ms.map(m=>'<tr><td>'+escH(m.store)+'</td><td>'+escH(m.email)+'</td><td>৳'+m.balance+'</td><td>'+(m.disabled?'<span class=bad>disabled</span>':'<span class=ok>active</span>')+'</td>'
+'<td><button class="btn btn2" onclick="toggleMerchant(\\''+m.id+'\\')">'+(m.disabled?'Enable':'Disable')+'</button></td></tr>').join('')+'</table></div>'
+ms.map(m=>'<div class=card><h4>'+escH(m.store)+' — methods / webhook / device</h4>'
+Object.keys(m.methods).map(k=>'<div class=methodhead><img src="/'+k+'.png" alt="'+k+'"><b style="text-transform:capitalize">'+k+'</b></div><input id="mm_'+m.id+'_'+k+'" value="'+escH(m.methods[k].number||'')+'" placeholder="01XXXXXXXXX"><div class=methodrow><label><input type=checkbox id="mmo_'+m.id+'_'+k+'" '+(m.methods[k].on?'checked':'')+'> On</label></div>').join('')
+'<button class=btn onclick="saveMerchantMethods(\\''+m.id+'\\')">Save Numbers</button>'
+'<label>Webhook URL</label><input id="wh_'+m.id+'" value="'+escH(m.webhookUrl||'')+'">'
+'<label>Webhook Secret</label><input value="'+escH(m.webhookSecret)+'" readonly>'
+'<button class="btn btn2" onclick="saveMerchantWebhook(\\''+m.id+'\\')">Save Webhook</button> '
+'<button class="btn btn2" onclick="regenWebhookSecret(\\''+m.id+'\\')">New Secret</button> '
+'<button class="btn btn2" onclick="regenDevice(\\''+m.id+'\\')">New SMS Device Key</button>'
+'<p id="out_'+m.id+'"></p></div>').join('')+'</div>'

+'<div class=card><h3>🔑 API Keys</h3><div class=tablewrap><table><tr><th>Merchant</th><th>Key</th><th>Status</th><th>Action</th></tr>'
+ms.flatMap(m=>m.apiKeys.map(k=>'<tr><td>'+escH(m.store)+'</td><td><code>'+escH(k.prefix)+'…</code></td><td>'+(k.revoked?'<span class=bad>revoked</span>':'<span class=ok>active</span>')+'</td><td>'+(k.revoked?'':'<button class="btn btn2" onclick="revokeKey(\\''+m.id+'\\',\\''+k.id+'\\')">Revoke</button>')+'</td></tr>')).join('')
+'</table></div></div>'

+'<div class=card><h3>🧾 Payments</h3><input id=paysearch placeholder="Search ID / order / TrxID / status / amount" oninput="renderPayments()">'
+'<div id=paylist></div></div>';
renderPayments();}
function renderPayments(){const q=(document.getElementById('paysearch')?.value||'').toLowerCase();
const list=D.payments.filter(p=>!q||JSON.stringify(p).toLowerCase().includes(q));
paylist.innerHTML='<div class=tablewrap><table><tr><th>ID</th><th>Order</th><th>Amount</th><th>Method</th><th>Status</th><th>TrxID</th><th>Action</th></tr>'
+list.map(p=>'<tr><td><code>'+escH(p.id)+'</code></td><td>'+escH(p.orderId||'')+'</td><td>৳'+p.amount+'</td><td>'+(p.method?'<img class=adminlogo src="/'+p.method+'.png" alt=""> '+escH(p.method):'')+'</td><td>'+escH(p.status)+'</td><td>'+escH(p.trxid||'')+'</td><td>'
+(p.status==='pending'?'<button class=btn onclick="act(\\''+p.id+'\\',\\'approve\\')">Approve</button> <button class="btn btn2" onclick="act(\\''+p.id+'\\',\\'reject\\')">Reject</button>':'')
+'</td></tr>').join('')+'</table></div><p class=muted>'+list.length+' payments</p>';}
async function post(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});return r.json();}
async function saveSettings(){const methods={};Object.keys(D.settings.methods).forEach(k=>{methods[k]={label:document.getElementById('ml_'+k).value,on:document.getElementById('mo_'+k).checked,number:k==='eps'?'':document.getElementById('mn_'+k).value.trim()};});
const d=await post('/api/admin/settings',{siteName:s_siteName.value,tagline:s_tagline.value,logoText:s_logoText.value,support:s_support.value,maintenance:s_maintenance.checked,checkout:{epsOn:s_epsOn.checked,expiryMinutes:Number(s_expiry.value)||15,cancelText:s_cancel.value},methods});
setmsg.textContent=d.ok?'Saved ✅':'Error';load();}
async function toggleMerchant(id){await post('/api/admin/merchants/'+id+'/toggle');load();}
async function saveMerchantMethods(id){const m=D.merchants.find(x=>x.id===id);const methods={};Object.keys(m.methods).forEach(k=>methods[k]={number:document.getElementById('mm_'+id+'_'+k).value.trim(),on:document.getElementById('mmo_'+id+'_'+k).checked});
await post('/api/admin/merchants/'+id+'/methods',{methods});load();}
async function saveMerchantWebhook(id){await post('/api/admin/merchants/'+id+'/webhook',{webhookUrl:document.getElementById('wh_'+id).value.trim()});load();}
async function regenWebhookSecret(id){await post('/api/admin/merchants/'+id+'/webhook-secret/regen');load();}
async function regenDevice(id){const d=await post('/api/admin/merchants/'+id+'/device-key/regen');document.getElementById('out_'+id).innerHTML='New Device Key (একবারই): <code>'+d.device_key+'</code>';}
async function revokeKey(mid,kid){await post('/api/admin/merchants/'+mid+'/keys/'+kid+'/revoke');load();}
async function act(id,a){await post('/api/admin/payments/'+id+'/'+a);load();}
load();</script>`);}
const server=http.createServer(async(req,res)=>{
try{
const u=new URL(req.url,SITE_URL);const pth=u.pathname;const method=req.method;
if(settings().maintenance&&pth!=='/admin'&&pth!=='/health'&&!pth.startsWith('/api/admin/')&&!['/bkash.png','/nagad.png','/rocket.png','/upay.png'].includes(pth)){if(pth.startsWith('/api/'))return json(res,503,{status:false,message:'Maintenance চলছে, একটু পরে চেষ্টা করুন'});return html(res,503,maintenancePage());}
if(method==='GET'&&pth==='/')return html(res,200,landing());
if(method==='GET'&&pth==='/register')return html(res,200,authPage('register'));
if(method==='GET'&&pth==='/login')return html(res,200,authPage('login'));
if(method==='GET'&&pth==='/dashboard')return html(res,200,dashboardPage());
if(method==='GET'&&pth==='/admin')return html(res,200,adminPage());
if(method==='GET'&&pth==='/health')return json(res,200,{ok:true,service:settings().siteName,maintenance:!!settings().maintenance});
if(method==='GET'&&['/bkash.png','/nagad.png','/rocket.png','/upay.png'].includes(pth)){try{const f=fs.readFileSync(path.join(__dirname,pth.slice(1)));res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public,max-age=86400'});return res.end(f);}catch(e){return html(res,404,'not found');}}
let m;
if(method==='GET'&&(m=pth.match(/^\/pay\/([\w-]+)$/))){const pay=db.payments.find(x=>x.id===m[1]);if(!pay)return html(res,404,layout('Not found','<div class=wrap><div class=card>Payment পাওয়া যায়নি</div></div>'));
if(pay.status==='pending'&&pay.expiresAt<Date.now()){pay.status='expired';save();}
const mer=db.merchants.find(x=>x.id===pay.merchantId);if(!mer||mer.disabled)return html(res,503,maintenancePage());return html(res,200,checkoutPage(pay,mer));}
const body=['POST','PUT','DELETE'].includes(method)?await readBody(req):{};
// Auth
if(method==='POST'&&pth==='/api/auth/register'){const{email,password,name,store}=body;
if(!email||!password||password.length<6)return json(res,400,{error:'Email ও কমপক্ষে 6 অক্ষরের password দিন'});
if(db.merchants.find(x=>x.email===String(email).toLowerCase()))return json(res,409,{error:'এই email-এ account আছে'});
const hp=hashPass(password);const deviceKey='ksp_dev_'+token();
const mer={id:uid('mer_'),email:String(email).toLowerCase(),name:name||'',store:store||'My Store',passHash:hp.hash,salt:hp.salt,balance:0,methods:defaultMethods(),webhookUrl:'',webhookSecret:token(),deviceKeyHash:sha(deviceKey),apiKeys:[],created:Date.now()};
db.merchants.push(mer);const t=token();db.sessions[t]={merchantId:mer.id,exp:Date.now()+30*864e5};saveNow();
res.setHeader('Set-Cookie',`kspay_session=${t}; HttpOnly; Path=/; Max-Age=${30*86400}; SameSite=Lax`);
return json(res,201,{ok:true,merchant:publicMerchant(mer),device_key:deviceKey});}
if(method==='POST'&&pth==='/api/auth/login'){const mer=db.merchants.find(x=>x.email===String(body.email||'').toLowerCase());
if(!mer||!checkPass(String(body.password||''),mer))return json(res,401,{error:'Email/password ভুল'});
if(mer.disabled)return json(res,403,{error:'Account disabled, admin-এর সাথে যোগাযোগ করুন'});
const t=token();db.sessions[t]={merchantId:mer.id,exp:Date.now()+30*864e5};save();
res.setHeader('Set-Cookie',`kspay_session=${t}; HttpOnly; Path=/; Max-Age=${30*86400}; SameSite=Lax`);
return json(res,200,{ok:true,merchant:publicMerchant(mer)});}
if(method==='POST'&&pth==='/api/auth/logout'){const t=cookies(req).kspay_session;delete db.sessions[t];save();
res.setHeader('Set-Cookie','kspay_session=; HttpOnly; Path=/; Max-Age=0');return json(res,200,{ok:true});}
// Merchant dashboard APIs
const me0=merchantFromReq(req);const me=(me0&&!me0.disabled)?me0:null;
if(pth.startsWith('/api/')&&!pth.startsWith('/api/v1/')&&!pth.startsWith('/api/auth/')&&!pth.startsWith('/api/admin/')&&pth!=='/api/sms'&&!pth.match(/^\/api\/payments\/[\w-]+\/(claim|status)$/)&&!me)
return json(res,401,{error:'Login করুন'});
if(method==='GET'&&pth==='/api/dashboard')return json(res,200,{merchant:publicMerchant(me),payments:db.payments.filter(x=>x.merchantId===me.id).slice(-100).reverse()});
if(method==='POST'&&pth==='/api/methods'){METHODS.forEach(k=>{if(body.methods&&body.methods[k])me.methods[k]={number:String(body.methods[k].number||'').replace(/\D/g,''),on:!!body.methods[k].on};});saveNow();return json(res,200,{ok:true,methods:me.methods});}
if(method==='POST'&&pth==='/api/keys'){const key='ksp_live_'+token();me.apiKeys.push({id:uid('key_'),hash:sha(key),prefix:key.slice(0,16),created:Date.now(),revoked:false});saveNow();return json(res,201,{api_key:key});}
if(method==='DELETE'&&(m=pth.match(/^\/api\/keys\/([\w-]+)$/))){const k=me.apiKeys.find(x=>x.id===m[1]);if(k)k.revoked=true;saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&pth==='/api/webhook'){me.webhookUrl=String(body.webhookUrl||'');saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&pth==='/api/device-key/regen'){const key='ksp_dev_'+token();me.deviceKeyHash=sha(key);saveNow();return json(res,200,{device_key:key});}
// Public payment API
if(method==='POST'&&pth==='/api/v1/payments/create'){const mer=apiMerchant(req);if(!mer)return json(res,401,{status:false,message:'Invalid API key'});
const amount=Number(body.amount);if(!amount||amount<=0)return json(res,400,{status:false,message:'amount ঠিক দিন'});
const pay={id:uid('pay_'),merchantId:mer.id,amount,orderId:body.order_id||null,customerName:body.customer_name||null,customerPhone:body.customer_phone||null,customerEmail:body.customer_email||null,
redirectUrl:body.redirect_url||null,cancelUrl:body.cancel_url||null,webhookUrl:body.webhook_url||null,status:'pending',method:null,sender:null,trxid:null,created:Date.now(),expiresAt:Date.now()+(settings().checkout.expiryMinutes||15)*60e3,webhookDeliveries:[]};
db.payments.push(pay);saveNow();
return json(res,201,{status:true,payment_id:pay.id,payment_url:`${SITE_URL}/pay/${pay.id}`,amount,currency:'BDT',payment_status:'pending',expires_at:new Date(pay.expiresAt).toISOString()});}
if(method==='GET'&&(m=pth.match(/^\/api\/v1\/payments\/([\w-]+)$/))){const mer=apiMerchant(req);if(!mer)return json(res,401,{status:false,message:'Invalid API key'});
const pay=db.payments.find(x=>x.id===m[1]&&x.merchantId===mer.id);if(!pay)return json(res,404,{status:false,message:'Payment not found'});
if(pay.status==='pending'&&pay.expiresAt<Date.now()){pay.status='expired';save();}
return json(res,200,{status:true,payment_id:pay.id,order_id:pay.orderId,amount:pay.amount,currency:'BDT',payment_status:pay.status,trx_id:pay.trxid,payment_method:pay.method});}
// Checkout claim/status
if(method==='POST'&&(m=pth.match(/^\/api\/payments\/([\w-]+)\/claim$/))){const pay=db.payments.find(x=>x.id===m[1]);if(!pay)return json(res,404,{error:'Payment not found'});
if(pay.status==='completed')return json(res,200,{status:'completed',message:'Payment already completed ✅'});
if(pay.expiresAt<Date.now()){pay.status='expired';save();return json(res,410,{error:'Payment-এর মেয়াদ শেষ'});}
const trxid=String(body.trxid||'').trim().toUpperCase();if(!trxid)return json(res,400,{error:'TrxID দিন'});
const dup=db.payments.find(x=>x.id!==pay.id&&x.merchantId===pay.merchantId&&x.trxid===trxid&&x.status==='completed');
if(dup)return json(res,409,{error:'এই TrxID আগেই ব্যবহার হয়েছে'});
pay.method=METHODS.includes(body.method)?body.method:pay.method;pay.sender=String(body.sender||'').replace(/\D/g,'')||null;pay.trxid=trxid;saveNow();
const s=db.sms.find(x=>x.merchantId===pay.merchantId&&x.trxid===trxid&&!x.matchedPaymentId);
if(s){if(Number(s.amount)!==Number(pay.amount))return json(res,200,{status:'pending',message:'Amount মিলছে না, merchant check করবে'});
if(pay.sender&&s.sender&&pay.sender!==s.sender)return json(res,200,{status:'pending',message:'Sender নম্বর মিলছে না'});
s.matchedPaymentId=pay.id;completePayment(pay,'sms');return json(res,200,{status:'completed',message:'Payment successful ✅'});}
return json(res,200,{status:'pending',message:'SMS আসলেই auto verify হবে, অপেক্ষা করুন…'});}
if(method==='GET'&&(m=pth.match(/^\/api\/payments\/([\w-]+)\/status$/))){const pay=db.payments.find(x=>x.id===m[1]);if(!pay)return json(res,404,{error:'not found'});
if(pay.status==='pending'&&pay.expiresAt<Date.now()){pay.status='expired';save();}
return json(res,200,{status:pay.status,redirect_url:pay.status==='completed'?pay.redirectUrl:null});}
// SMS ingestion (Android app)
if(method==='POST'&&pth==='/api/sms'){const key=req.headers['x-ks-device-key']||req.headers['x-device-key']||body.device_key||'';
const mer=db.merchants.find(x=>!x.disabled&&x.deviceKeyHash&&safeEq(x.deviceKeyHash,sha(key)));
if(!mer)return json(res,401,{error:'Invalid device key'});
if(body.ping)return json(res,200,{ok:true,merchant:mer.store});
const parsed=parseSms(body.text||body.message||'');
if(!parsed)return json(res,200,{ok:true,ignored:true});
const existing=db.sms.find(x=>x.merchantId===mer.id&&x.trxid===parsed.trxid);
if(existing)return json(res,200,{ok:true,duplicate:true,matched:!!existing.matchedPaymentId});
const s={id:uid('sms_'),merchantId:mer.id,...parsed,raw:String(body.text||body.message||'').slice(0,500),created:Date.now(),matchedPaymentId:null};
db.sms.push(s);saveNow();const pay=tryMatchSms(s);
return json(res,200,{ok:true,matched:!!pay,payment_id:pay?pay.id:null});}
// Admin
if(method==='POST'&&pth==='/api/admin/login'){if(!ADMIN_PASS||!safeEq(body.password||'',ADMIN_PASS))return json(res,401,{error:'unauthorized'});
const t=token();db.adminSessions[t]=Date.now()+864e5;save();
res.setHeader('Set-Cookie',`kspay_admin=${t}; HttpOnly; Path=/; Max-Age=86400; SameSite=Lax`);return json(res,200,{ok:true});}
if(pth.startsWith('/api/admin/')&&pth!=='/api/admin/login'&&!isAdmin(req))return json(res,401,{error:'admin login করুন'});
if(method==='GET'&&pth==='/api/admin/data')return json(res,200,{settings:settings(),merchants:db.merchants.map(publicMerchant),payments:db.payments.slice(-200).reverse(),smsCount:db.sms.length});
if(method==='POST'&&pth==='/api/admin/settings'){const b=body;db.settings={siteName:String(b.siteName||'KS Pay').slice(0,60),tagline:String(b.tagline||'').slice(0,160),logoText:String(b.logoText||b.siteName||'KS Pay').slice(0,40),support:String(b.support||'সাপোর্ট').slice(0,120),maintenance:!!b.maintenance,checkout:{epsOn:!!(b.checkout&&b.checkout.epsOn),expiryMinutes:Math.min(120,Math.max(1,Number(b.checkout&&b.checkout.expiryMinutes)||15)),cancelText:String((b.checkout&&b.checkout.cancelText)||'বাতিল করে মার্চেন্টে ফিরে যান').slice(0,120)},methods:{}};
Object.keys(DEFAULT_SETTINGS.methods).forEach(k=>{const v=(b.methods&&b.methods[k])||{};db.settings.methods[k]={label:String(v.label||DEFAULT_SETTINGS.methods[k].label).slice(0,60),on:v.on!==false,number:String(v.number||'').replace(/\D/g,'')};});
saveNow();return json(res,200,{ok:true,settings:db.settings});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/toggle$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});mer.disabled=!mer.disabled;saveNow();return json(res,200,{ok:true,disabled:!!mer.disabled});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/methods$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});METHODS.forEach(k=>{if(body.methods&&body.methods[k])mer.methods[k]={number:String(body.methods[k].number||'').replace(/\D/g,''),on:!!body.methods[k].on};});saveNow();return json(res,200,{ok:true,methods:mer.methods});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/webhook$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});mer.webhookUrl=String(body.webhookUrl||'');saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/webhook-secret\/regen$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});mer.webhookSecret=token();saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/device-key\/regen$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});const key='ksp_dev_'+token();mer.deviceKeyHash=sha(key);saveNow();return json(res,200,{ok:true,device_key:key});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/merchants\/([\w-]+)\/keys\/([\w-]+)\/revoke$/))){const mer=db.merchants.find(x=>x.id===m[1]);if(!mer)return json(res,404,{error:'not found'});const k=(mer.apiKeys||[]).find(x=>x.id===m[2]);if(k)k.revoked=true;saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&(m=pth.match(/^\/api\/admin\/payments\/([\w-]+)\/(approve|reject)$/))){const pay=db.payments.find(x=>x.id===m[1]);if(!pay)return json(res,404,{error:'not found'});
if(m[2]==='approve')completePayment(pay,'admin');else if(pay.status==='pending')pay.status='failed';saveNow();
return json(res,200,{ok:true,status:pay.status});}
return html(res,404,layout('404','<div class=wrap><div class=card>Page পাওয়া যায়নি</div></div>'));
}catch(e){console.error(e);return json(res,500,{error:'Server error'});}
});
server.listen(PORT,()=>console.log(`KS Pay running on ${SITE_URL} (port ${PORT})`));
