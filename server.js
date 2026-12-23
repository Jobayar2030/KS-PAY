// KS Pay — own-brand SMS-verified payment gateway (no external dependencies)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),net=require('net'),tls=require('tls');
const PORT=process.env.PORT||3000;
const SITE_URL=(process.env.SITE_URL||`http://localhost:${PORT}`).replace(/\/$/,'');
const ADMIN_PASS=process.env.ADMIN_PASS||'';
// Password-reset email (optional): SMTP_HOST, SMTP_PORT (465=SSL, 587=STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM.
// If SMTP is not configured, /forgot shows an admin/support fallback message instead of sending a reset link.
const DB_FILE=path.join(__dirname,'data','db.json');
fs.mkdirSync(path.dirname(DB_FILE),{recursive:true});
const DEFAULT_DESIGN={primary:'#7c3aed',background:'#f5f6ff',card:'#ffffff',button:'#7c3aed',text:'#17122e',checkoutAccent:'#06b6d4',logoInitials:'KS',heroTitle:'নিজের নামে Auto Payment Gateway',heroSubtitle:'bKash • Nagad • Rocket • Upay — customer Send Money করবে, SMS আসলেই payment auto verify, আপনার site-এ webhook যাবে।',buttonText:'Free Account খুলুন',footerText:'KS Pay একটি SMS-verification system; এটি licensed bank/payment gateway নয়। Personal MFS নম্বরে commercial collection-এর ঝুঁকি merchant-এর।',features:[{title:'⚡ Auto Verification',text:'TrxID + amount + sender match হলেই payment completed, duplicate TrxID একবারই credit।'},{title:'🔌 API + Webhook',text:'REST API দিয়ে payment create, hosted checkout, HMAC-signed webhook — যেকোনো website-এ লাগানো যায়।'},{title:'📱 নিজের নম্বরেই টাকা',text:'টাকা সরাসরি আপনার bKash/Nagad নম্বরে, মাঝখানে কেউ টাকা ধরে না।'},{title:'🧾 Dashboard',text:'Balance, transactions, API key, payment method on/off — সব admin থেকে control।'}]};
const DEFAULT_SETTINGS={siteName:'KS Pay',tagline:'নিজের নামে Auto Payment Gateway',logoText:'KS Pay',support:'সাপোর্ট',maintenance:false,design:JSON.parse(JSON.stringify(DEFAULT_DESIGN)),checkout:{epsOn:true,expiryMinutes:15,cancelText:'বাতিল করে মার্চেন্টে ফিরে যান'},methods:{nagad:{label:'Nagad Personal',on:true,number:''},rocket:{label:'Rocket Personal',on:true,number:''},bkash:{label:'bKash Live Payment',on:true,number:''},upay:{label:'Upay Personal',on:true,number:''},eps:{label:'EPS Live Payment',on:true,number:''}}};
let db={merchants:[],payments:[],sms:[],sessions:{},adminSessions:{},settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS))};
try{db=Object.assign(db,JSON.parse(fs.readFileSync(DB_FILE,'utf8')));}catch(e){}
db.settings=Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),db.settings||{});
db.settings.checkout=Object.assign({},DEFAULT_SETTINGS.checkout,(db.settings||{}).checkout||{});
db.settings.design=Object.assign(JSON.parse(JSON.stringify(DEFAULT_DESIGN)),(db.settings||{}).design||{});
if(db.settings.design.primary==='#f5c542'&&db.settings.design.background==='#07122b'){const keep=db.settings.design;db.settings.design=Object.assign(JSON.parse(JSON.stringify(DEFAULT_DESIGN)),{logoInitials:keep.logoInitials,heroTitle:keep.heroTitle,heroSubtitle:keep.heroSubtitle,buttonText:keep.buttonText,footerText:keep.footerText,features:keep.features});}
if(!Array.isArray(db.settings.design.features)||!db.settings.design.features.length)db.settings.design.features=JSON.parse(JSON.stringify(DEFAULT_DESIGN.features));
const _sm=(db.settings||{}).methods||{};db.settings.methods={};Object.keys(DEFAULT_SETTINGS.methods).forEach(k=>db.settings.methods[k]=Object.assign({},DEFAULT_SETTINGS.methods[k],_sm[k]||{}));
function settings(){return db.settings;}
function design(){return Object.assign({},DEFAULT_DESIGN,(db.settings&&db.settings.design)||{});}
const hexOk=v=>/^#[0-9a-fA-F]{6}$/.test(String(v||''));
function contrast(hex){if(!hexOk(hex))return '#111111';const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4));const L=0.2126*c[0]+0.7152*c[1]+0.0722*c[2];return L>0.35?'#111111':'#ffffff';}
function cssVars(){const d=design();const col=(v,f)=>hexOk(v)?v:f;return `:root{--primary:${col(d.primary,'#7c3aed')};--bg:${col(d.background,'#f5f6ff')};--card:${col(d.card,'#ffffff')};--button:${col(d.button,'#7c3aed')};--text:${col(d.text,'#17122e')};--accent:${col(d.checkoutAccent,'#06b6d4')};--btn-text:${contrast(col(d.button,'#7c3aed'))};--accent-text:${contrast(col(d.checkoutAccent,'#06b6d4'))};--primary-text:${contrast(col(d.primary,'#7c3aed'))};--card-text:${contrast(col(d.card,'#ffffff'))};--shadow:0 18px 45px rgba(76,29,149,.14)} html[data-theme=dark]{--bg:#0b0620;--card:#1b1240;--text:#f4f2ff;--card-text:#f4f2ff;--shadow:0 18px 45px rgba(0,0,0,.45)}`;}
function sanitizeDesign(v){v=v||{};const col=(x,f)=>hexOk(x)?String(x).toLowerCase():f;const feats=Array.isArray(v.features)?v.features.slice(0,8).map(f=>({title:String((f&&f.title)||'').slice(0,80),text:String((f&&f.text)||'').slice(0,300)})).filter(f=>f.title||f.text):[];
return{primary:col(v.primary,DEFAULT_DESIGN.primary),background:col(v.background,DEFAULT_DESIGN.background),card:col(v.card,DEFAULT_DESIGN.card),button:col(v.button,DEFAULT_DESIGN.button),text:col(v.text,DEFAULT_DESIGN.text),checkoutAccent:col(v.checkoutAccent,DEFAULT_DESIGN.checkoutAccent),logoInitials:String(v.logoInitials||DEFAULT_DESIGN.logoInitials).slice(0,4),heroTitle:String(v.heroTitle||DEFAULT_DESIGN.heroTitle).slice(0,160),heroSubtitle:String(v.heroSubtitle||DEFAULT_DESIGN.heroSubtitle).slice(0,400),buttonText:String(v.buttonText||DEFAULT_DESIGN.buttonText).slice(0,60),footerText:String(v.footerText||DEFAULT_DESIGN.footerText).slice(0,400),features:feats.length?feats:JSON.parse(JSON.stringify(DEFAULT_DESIGN.features))};}
function logoHtml(){const t=esc(settings().logoText||settings().siteName||'KS Pay');const ini=esc(design().logoInitials||'KS');return `<img class="logoimg" src="/logo.webp" alt="${ini}"> `+t.replace(/Pay$/i,'<b>Pay</b>');}
let saveTimer=null;
function writeLocalDb(){const tmp=DB_FILE+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db,null,2));fs.renameSync(tmp,DB_FILE);}
function save(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{writeLocalDb();schedulePush();},30);}
function saveNow(){writeLocalDb();schedulePush();}
// --- Durable data: encrypted db backup in GitHub branch (Render free disk is ephemeral) ---
// Env: KS_GITHUB_TOKEN (fine-grained PAT, Contents read/write on KS_GITHUB_REPO),
// KS_DATA_KEY (long random passphrase, min 24 chars; encrypts data before upload),
// optional KS_GITHUB_REPO (default Jobayar2030/KS-PAY), KS_DATA_BRANCH (default ks-data).
const GH_TOKEN=process.env.KS_GITHUB_TOKEN||'',GH_REPO=process.env.KS_GITHUB_REPO||'Jobayar2030/KS-PAY',GH_BRANCH=process.env.KS_DATA_BRANCH||'ks-data',DATA_KEY=process.env.KS_DATA_KEY||'',DATA_ID=process.env.KS_DATA_ID||'';
const persistStatus={configured:!!((GH_TOKEN||DATA_ID)&&DATA_KEY.length>=24),loaded:false,lastPush:null,lastError:!(GH_TOKEN||DATA_ID)?'KS_GITHUB_TOKEN বা KS_DATA_ID set নাই':(DATA_KEY.length<24?'KS_DATA_KEY কমপক্ষে 24 অক্ষর দিন':null)};
let ghSha=null,ghTimer=null,ghPushing=false,ghDirty=false;
function encryptDb(){const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',crypto.scryptSync(DATA_KEY,'ks-pay-data-v1',32),iv);
const data=Buffer.concat([c.update(JSON.stringify(db),'utf8'),c.final()]);return JSON.stringify({v:1,iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),data:data.toString('base64')});}
function decryptDb(text){const o=JSON.parse(text);const d=crypto.createDecipheriv('aes-256-gcm',crypto.scryptSync(DATA_KEY,'ks-pay-data-v1',32),Buffer.from(o.iv,'base64'));
d.setAuthTag(Buffer.from(o.tag,'base64'));return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString('utf8'));}
async function ghApi(pathname,opts){const r=await fetch('https://api.github.com/repos/'+GH_REPO+pathname,Object.assign({headers:{Authorization:'Bearer '+GH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'KS-Pay'}},opts||{}));
const t=await r.text();let j=null;try{j=JSON.parse(t);}catch(e){}return{status:r.status,json:j};}
function ghWriteOpts(body){return{method:'PUT',headers:{Authorization:'Bearer '+GH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'KS-Pay','Content-Type':'application/json'},body:JSON.stringify(body)};}
async function ensureBranch(){const ref=await ghApi('/git/ref/heads/'+encodeURIComponent(GH_BRANCH));if(ref.status===200)return true;
const main=await ghApi('/git/ref/heads/main');if(main.status!==200||!main.json||!main.json.object)throw new Error('main branch পাওয়া যায়নি');
const cr=await ghApi('/git/refs',{method:'POST',headers:{Authorization:'Bearer '+GH_TOKEN,Accept:'application/vnd.github+json','User-Agent':'KS-Pay','Content-Type':'application/json'},body:JSON.stringify({ref:'refs/heads/'+GH_BRANCH,sha:main.json.object.sha})});
if(cr.status!==201&&cr.status!==422)throw new Error('data branch তৈরি হয়নি ('+cr.status+')');return true;}
async function pushDb(){if(!persistStatus.configured)return;if(ghPushing){ghDirty=true;return;}ghPushing=true;
try{if(!GH_TOKEN&&DATA_ID){const parts=DATA_ID.split('|');const body=new URLSearchParams({access_token:parts[0],title:'KS Pay Data',content:JSON.stringify([{tag:'p',children:[encryptDb()]}]),return_content:'false'});
const r=await fetch('https://api.telegra.ph/editPage/'+encodeURIComponent(parts[1]),{method:'POST',headers:{'User-Agent':'KS-Pay/1.0'},body});
const j=await r.json().catch(()=>null);
if(!r.ok||!j||!j.ok)throw new Error('Data save হয়নি ('+r.status+')');persistStatus.lastPush=new Date().toISOString();persistStatus.lastError=null;}
else{await ensureBranch();const body={message:'KS Pay data backup',content:Buffer.from(encryptDb()).toString('base64'),branch:GH_BRANCH};if(ghSha)body.sha=ghSha;
let r=await ghApi('/contents/data/db.enc.json',ghWriteOpts(body));
if(r.status===409||r.status===422){const cur=await ghApi('/contents/data/db.enc.json?ref='+encodeURIComponent(GH_BRANCH));if(cur.status===200&&cur.json){body.sha=cur.json.sha;ghSha=cur.json.sha;
r=await ghApi('/contents/data/db.enc.json',ghWriteOpts(body));}}
if(r.status!==200&&r.status!==201)throw new Error('GitHub save হয়নি ('+r.status+')');
if(r.json&&r.json.content)ghSha=r.json.content.sha;persistStatus.lastPush=new Date().toISOString();persistStatus.lastError=null;}}
catch(e){persistStatus.lastError=String(e.message||e);console.error('[persist]',persistStatus.lastError);}
ghPushing=false;if(ghDirty){ghDirty=false;schedulePush();}}
function schedulePush(){if(!persistStatus.configured)return;clearTimeout(ghTimer);ghTimer=setTimeout(pushDb,2500);}
function normalizeDb(){db.settings=Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),db.settings||{});
db.settings.checkout=Object.assign({},DEFAULT_SETTINGS.checkout,(db.settings||{}).checkout||{});
db.settings.design=Object.assign(JSON.parse(JSON.stringify(DEFAULT_DESIGN)),(db.settings||{}).design||{});
const sm=(db.settings||{}).methods||{};db.settings.methods={};Object.keys(DEFAULT_SETTINGS.methods).forEach(k=>db.settings.methods[k]=Object.assign({},DEFAULT_SETTINGS.methods[k],sm[k]||{}));
if(!Array.isArray(db.merchants))db.merchants=[];if(!Array.isArray(db.payments))db.payments=[];if(!Array.isArray(db.sms))db.sms=[];
if(!db.sessions)db.sessions={};if(!db.adminSessions)db.adminSessions={};}
async function loadRemoteDb(){if(!persistStatus.configured)return;
try{if(!GH_TOKEN&&DATA_ID){const parts=DATA_ID.split('|');
const r=await fetch('https://api.telegra.ph/getPage/'+encodeURIComponent(parts[1])+'?return_content=true',{headers:{'User-Agent':'KS-Pay/1.0'}});
const j=await r.json().catch(()=>null);
const enc=j&&j.ok&&j.result&&Array.isArray(j.result.content)&&j.result.content[0]&&Array.isArray(j.result.content[0].children)?String(j.result.content[0].children[0]||''):'';
if(!enc.startsWith('{')){await pushDb();return;}
const parsed=decryptDb(enc);
db=Object.assign({merchants:[],payments:[],sms:[],sessions:{},adminSessions:{},settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS))},parsed);
normalizeDb();writeLocalDb();persistStatus.loaded=true;persistStatus.lastError=null;console.log('[persist] data loaded');return;}
const r=await ghApi('/contents/data/db.enc.json?ref='+encodeURIComponent(GH_BRANCH));
if(r.status===404){await pushDb();return;}
if(r.status!==200||!r.json||!r.json.content)throw new Error('GitHub data পড়া যায়নি ('+r.status+')');
ghSha=r.json.sha;const parsed=decryptDb(Buffer.from(r.json.content,'base64').toString('utf8'));
db=Object.assign({merchants:[],payments:[],sms:[],sessions:{},adminSessions:{},settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS))},parsed);
normalizeDb();writeLocalDb();persistStatus.loaded=true;persistStatus.lastError=null;console.log('[persist] data loaded from GitHub branch '+GH_BRANCH);
}catch(e){persistStatus.lastError=String(e.message||e);console.error('[persist]',persistStatus.lastError);}}

const uid=p=>p+crypto.randomBytes(9).toString('hex');
const token=()=>crypto.randomBytes(32).toString('hex');
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPass(p){const salt=crypto.randomBytes(16).toString('hex');return{salt,hash:crypto.scryptSync(p,salt,64).toString('hex')};}
function checkPass(p,m){try{return crypto.timingSafeEqual(Buffer.from(crypto.scryptSync(p,m.salt,64).toString('hex')),Buffer.from(m.passHash));}catch(e){return false;}}
function safeEq(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function json(res,code,obj){const b=JSON.stringify(obj);res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(b);}
function html(res,code,body){res.writeHead(code,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(body);}
function smtpFromAddr(){const f=String(process.env.SMTP_FROM||'');const m=f.match(/<([^>]+)>/);return (m?m[1]:f).trim();}
function smtpConfigured(){return !!(process.env.SMTP_HOST&&smtpFromAddr());}
// Minimal SMTP client (no external dependencies): SSL on 465, STARTTLS on 587, AUTH LOGIN when SMTP_USER is set.
function sendMail(to,subject,text){return new Promise((resolve,reject)=>{
const host=process.env.SMTP_HOST,port=Number(process.env.SMTP_PORT||587),user=process.env.SMTP_USER||'',pass=process.env.SMTP_PASS||'';
let sock=null,buf='',cur=[],waiters=[],done=false;
const timer=setTimeout(()=>fail(new Error('SMTP timeout')),15000);
function fail(e){if(done)return;done=true;clearTimeout(timer);try{if(sock)sock.destroy();}catch(_){}reject(e);}
function onData(d){buf+=d;let i;while((i=buf.indexOf('\r\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+2);cur.push(line);
if(/^\d{3}( |$)/.test(line)){const r={code:Number(line.slice(0,3)),lines:cur};cur=[];const w=waiters.shift();if(w)w(r);}}}
function reply(){return new Promise(r=>waiters.push(r));}
async function cmd(c,expect){sock.write(c+'\r\n');const r=await reply();
if(expect&&!expect.includes(r.code))throw new Error('SMTP '+c.split(' ')[0]+' rejected ('+r.code+')');return r;}
async function ehlo(){return cmd('EHLO '+(()=>{try{return new URL(SITE_URL).hostname;}catch(e){return 'localhost';}})(),[250]);}
(async()=>{
const secure=port===465||process.env.SMTP_SECURE==='1';
const greet=reply();
sock=secure?tls.connect({host,port,servername:host}):net.connect({host,port});
sock.setEncoding('utf8');sock.on('data',onData);sock.on('error',fail);
const g=await greet;if(g.code!==220)throw new Error('SMTP greeting rejected ('+g.code+')');
let eh=await ehlo();
if(!secure&&process.env.SMTP_STARTTLS!=='0'&&eh.lines.join('\n').toUpperCase().includes('STARTTLS')){
await cmd('STARTTLS',[220]);
const plain=sock;plain.removeListener('data',onData);
sock=tls.connect({socket:plain,servername:host});sock.setEncoding('utf8');sock.on('data',onData);sock.on('error',fail);
await new Promise((res,rej)=>{sock.once('secureConnect',res);sock.once('error',rej);});
eh=await ehlo();}
if(user){await cmd('AUTH LOGIN',[334]);await cmd(Buffer.from(user).toString('base64'),[334]);
await cmd(Buffer.from(pass).toString('base64'),[235]);}
await cmd('MAIL FROM:<'+smtpFromAddr()+'>',[250]);
await cmd('RCPT TO:<'+to+'>',[250,251]);
await cmd('DATA',[354]);
const headers='From: '+process.env.SMTP_FROM+'\r\nTo: <'+to+'>\r\nSubject: =?UTF-8?B?'+Buffer.from(subject).toString('base64')+'?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n';
const body=String(text).replace(/\r?\n/g,'\r\n').replace(/^\./gm,'..');
sock.write(headers+body+'\r\n.\r\n');
const sent=await reply();if(sent.code!==250)throw new Error('SMTP DATA rejected ('+sent.code+')');
try{sock.write('QUIT\r\n');}catch(e){}
done=true;clearTimeout(timer);sock.end();resolve(true);
})().catch(fail);
});}
async function sendResetEmail(to,link){
const site=settings().siteName;
await sendMail(to,site+' password reset',
site+' account-এর password reset করতে এই link-এ যান:\n\n'+link+'\n\nLink-টি 1 ঘণ্টা পর্যন্ত কাজ করবে। আপনি reset না চাইলে এই email ignore করুন।\n\n— '+site);}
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
function layout(title,body){return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/webp" href="/logo.webp"><link rel="apple-touch-icon" href="/logo.webp"><script>try{document.documentElement.dataset.theme=localStorage.getItem('kspay_theme')||'light'}catch(e){}</script><title>${esc(title)} — ${esc(settings().siteName)}</title><style>${cssVars()}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);transition:background .35s,color .35s}a{color:var(--primary);text-decoration:none}
.wrap{max-width:1080px;margin:auto;padding:20px}.nav{position:sticky;top:0;z-index:50;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 20px;background:color-mix(in srgb,var(--card) 88%,transparent);backdrop-filter:blur(14px);border-bottom:1px solid color-mix(in srgb,var(--primary) 30%,transparent);box-shadow:0 8px 30px rgba(76,29,149,.10)}
.logo{font-size:26px;font-weight:900;color:var(--text)}.logo b{color:var(--primary)}.logobadge{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:12px;background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff;font-size:15px;vertical-align:middle;box-shadow:0 8px 20px rgba(124,58,237,.35)}.btn{display:inline-block;background:linear-gradient(135deg,var(--button),var(--accent));color:#fff;font-weight:800;border:0;border-radius:12px;padding:12px 20px;cursor:pointer;transition:transform .2s,box-shadow .2s;box-shadow:0 10px 24px rgba(124,58,237,.28)}.btn:hover{transform:translateY(-2px);box-shadow:0 16px 32px rgba(124,58,237,.35)}.btn:active{transform:scale(.98)}
.btn2{background:var(--card);color:var(--text);border:1px solid var(--primary)}.card{background:var(--card);color:var(--card-text);border:1px solid color-mix(in srgb,var(--primary) 16%,transparent);border-radius:20px;padding:20px;margin:14px 0;box-shadow:var(--shadow);animation:fadeUp .55s ease both;transition:transform .25s,box-shadow .25s}.card:hover{transform:translateY(-3px)}@keyframes fadeUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px}input,select,textarea{width:100%;padding:12px;border-radius:12px;border:1.5px solid color-mix(in srgb,var(--primary) 28%,transparent);background:var(--bg);color:var(--text);margin:6px 0 12px;transition:border-color .2s,box-shadow .2s}input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 22%,transparent)}
label{font-size:14px;color:var(--text);opacity:.85}.muted{color:var(--text);opacity:.7}.big{font-size:42px;line-height:1.15}table{width:100%;border-collapse:collapse}td,th{padding:9px;border-bottom:1px solid var(--primary);text-align:left;font-size:14px}
code{background:var(--bg);padding:2px 6px;border-radius:6px;word-break:break-all}.tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch}.tablewrap table{min-width:520px}.mlogoimg{height:34px;max-width:120px;object-fit:contain;background:#fff;border-radius:8px;padding:3px 8px}.methodhead{display:flex;align-items:center;gap:10px;margin-top:10px}.methodhead img{height:30px;max-width:100px;object-fit:contain;background:#fff;border-radius:8px;padding:2px 6px}.methodrow{display:flex;align-items:center;gap:10px;margin:4px 0 14px}.methodrow label{display:flex;align-items:center;gap:6px;margin:0;cursor:pointer}.methodrow input[type=checkbox]{width:auto;margin:0}.ok{color:#3ddc84}.bad{color:#ff6b6b}.warn{color:var(--primary)}
.hero{background:linear-gradient(135deg,#2e1065,var(--primary) 55%,var(--accent));color:#fff;border-radius:28px;padding:38px 24px;margin:18px 0;box-shadow:0 30px 70px rgba(76,29,149,.35);overflow:hidden;position:relative}
.hero .muted{color:#e0e7ff;opacity:1}.heroGrid{display:grid;grid-template-columns:1.1fr .9fr;gap:26px;align-items:center}@media(max-width:760px){.heroGrid{grid-template-columns:1fr}}
.mock{background:#fff;color:#17122e;border-radius:22px;padding:18px;box-shadow:0 28px 60px rgba(0,0,0,.30);animation:floaty 4s ease-in-out infinite;max-width:380px;margin:auto;width:100%}
@keyframes floaty{0%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}}
.mockGrid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}.mockCard{border:1.5px solid #e5e7f5;border-radius:14px;padding:12px;text-align:center;font-size:13px;font-weight:700}.mockCard.sel{border-color:var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 35%,transparent)}
.mockCard img{height:34px;max-width:90%;object-fit:contain}.mockPay{background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff;text-align:center;font-weight:900;border-radius:14px;padding:15px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}.stat{text-align:center}.stat .num2{font-size:34px;font-weight:900;background:linear-gradient(135deg,var(--primary),var(--accent));-webkit-background-clip:text;background-clip:text;color:transparent}
.stepN{width:44px;height:44px;border-radius:50%;background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff;font-weight:900;display:flex;align-items:center;justify-content:center;font-size:19px;margin-bottom:10px}
details.card summary{cursor:pointer;font-weight:800;font-size:17px}details.card p{margin:12px 0 2px}
.skel{border-radius:20px;min-height:120px;background:linear-gradient(100deg,var(--card) 40%,color-mix(in srgb,var(--primary) 14%,var(--card)) 50%,var(--card) 60%);background-size:200% 100%;animation:shimmer 1.3s infinite;margin:14px 0}@keyframes shimmer{to{background-position:-200% 0}}
#toast{position:fixed;left:50%;bottom:24px;transform:translate(-50%,80px);background:#17122e;color:#fff;padding:14px 22px;border-radius:14px;font-weight:800;box-shadow:0 18px 45px rgba(0,0,0,.35);opacity:0;transition:.35s;z-index:999;max-width:92vw;text-align:center}#toast.show{transform:translate(-50%,0);opacity:1}
.copybtn{cursor:pointer;border:1px solid color-mix(in srgb,var(--primary) 35%,transparent);background:var(--bg);color:var(--text);border-radius:9px;padding:5px 10px;font-weight:700;transition:.2s}.copybtn:hover{border-color:var(--accent);transform:translateY(-1px)}code,.copyselect{cursor:pointer}
.themebtn{cursor:pointer;border:1px solid color-mix(in srgb,var(--primary) 35%,transparent);background:var(--card);color:var(--card-text);border-radius:12px;padding:10px 13px;font-size:16px}
.footgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:18px;text-align:left}
.logoimg{width:44px;height:44px;border-radius:13px;object-fit:cover;vertical-align:middle;box-shadow:0 10px 24px rgba(124,58,237,.35)}.heroimg{width:100%;border-radius:22px;box-shadow:0 28px 60px rgba(0,0,0,.32);display:block;animation:floaty 5s ease-in-out infinite}.mockwrap{margin-top:-46px;position:relative;z-index:2;padding:0 14px}.badge{display:inline-block;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.4);padding:6px 13px;border-radius:999px;font-weight:800;font-size:13px} input[type=color]{height:52px;padding:4px;cursor:pointer}.colorrow{display:grid;grid-template-columns:1fr 84px;gap:10px;align-items:end}.colorrow input[type=text]{margin-bottom:12px}.showgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin:18px 0}.showcard{padding:12px;overflow:hidden}.showcard img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:16px;display:block;transition:transform .45s ease}.showcard:hover img{transform:scale(1.035)}.showcard h3{margin:14px 6px 4px}.showcard p{margin:0 6px 8px}
.passwrap{position:relative}.passwrap input{padding-right:52px}.passtoggle{position:absolute;right:6px;top:6px;border:0;background:transparent;cursor:pointer;font-size:19px;padding:7px;line-height:1}
.checkrow{display:flex;align-items:center;gap:8px;margin:2px 0 14px;cursor:pointer}.checkrow input{width:auto;margin:0}
.authlinks{display:flex;gap:14px;flex-wrap:wrap;margin-top:16px;padding-top:14px;border-top:1px solid color-mix(in srgb,var(--primary) 18%,transparent)}
</style></head><body><div class="nav"><a class="logo" href="/">${logoHtml()}</a><div><a href="/#features">Features</a> &nbsp; <a href="/#pricing">Pricing</a> &nbsp; <a href="/login">Login</a> &nbsp; <a class="btn" href="/register">Register Free</a> <button class="themebtn" id="themebtn" onclick="toggleTheme()" title="Dark / Light">🌙</button></div></div>${body}<div class="wrap" style="padding-bottom:30px"><div class="card"><div class="footgrid"><div><div class="logo" style="font-size:21px">${logoHtml()}</div><p class="muted">${esc(design().footerText)}</p></div><div><b>Product</b><p><a href="/#features">Features</a><br><a href="/#how">কীভাবে কাজ করে</a><br><a href="/#pricing">Pricing</a><br><a href="/#faq">FAQ</a></p></div><div><b>Merchant</b><p><a href="/register">Register</a><br><a href="/login">Login</a><br><a href="/forgot">Forgot Password</a><br><a href="/dashboard">Dashboard</a></p></div><div><b>Support</b><p class="muted">${esc(settings().support)}</p></div></div></div></div><div id="toast"></div><script>
function toast(m){const t=document.getElementById('toast');t.textContent=m;t.classList.add('show');clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove('show'),2600);}
function selectCopyTarget(btn){let el=null;
if(btn){const box=btn.closest('p,div,td,li')||btn.parentElement;
if(box)el=box.querySelector('code,.copyselect,input[readonly]');
if(!el&&btn.previousElementSibling)el=btn.previousElementSibling;}
if(!el)return false;
try{if(el.tagName==='INPUT'||el.tagName==='TEXTAREA'){el.focus();el.select();el.setSelectionRange(0,el.value.length);}
else{const r=document.createRange();r.selectNodeContents(el);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);}
el.scrollIntoView({block:'nearest'});}catch(e){return false;}
return true;}
async function copyText(v,btn){v=String(v==null?'':v);
if(!v){toast('Copy করার কিছু নাই');return false;}
let ok=false;
try{if(navigator.clipboard&&navigator.clipboard.writeText&&window.isSecureContext){await navigator.clipboard.writeText(v);ok=true;}}catch(e){ok=false;}
if(!ok){try{const ta=document.createElement('textarea');ta.value=v;ta.setAttribute('readonly','');
ta.style.position='fixed';ta.style.top='0';ta.style.left='0';ta.style.opacity='0';ta.style.fontSize='16px';
document.body.appendChild(ta);ta.focus();ta.select();ta.setSelectionRange(0,ta.value.length);
ok=document.execCommand('copy');document.body.removeChild(ta);}catch(e){ok=false;}}
if(btn&&!btn._orig)btn._orig=btn.textContent;
if(ok){toast('Copied ✅');if(btn){btn.textContent='Copied ✅';clearTimeout(btn._h);btn._h=setTimeout(()=>btn.textContent=btn._orig,1800);}}
else{const sel=selectCopyTarget(btn);
toast(sel?'Copy হয়নি — লেখাটা select করে দিলাম, long-press করে Copy করুন':'Copy হয়নি, লেখাটা long-press করে manually copy করুন');
if(btn){btn.textContent=sel?'Select করা আছে 👆':'Copy হয়নি ❌';clearTimeout(btn._h);btn._h=setTimeout(()=>btn.textContent=btn._orig,2600);}}
return ok;}
document.addEventListener('click',function(e){
const el=e.target.closest?e.target.closest('code,.copyselect,input[readonly]'):null;
if(!el)return;
if(el.tagName==='INPUT'){el.select();try{el.setSelectionRange(0,el.value.length);}catch(err){}}
else if(el.textContent.trim()){try{const r=document.createRange();r.selectNodeContents(el);
const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);}catch(err){}}});
function toggleTheme(){const cur=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=cur;try{localStorage.setItem('kspay_theme',cur)}catch(e){}themeIcon();}
function togglePass(id,btn){const i=document.getElementById(id);if(!i)return;const show=i.type==='password';i.type=show?'text':'password';btn.textContent=show?'🙈':'👁️';btn.setAttribute('aria-label',show?'Password লুকান':'Password দেখুন');i.focus();}
function themeIcon(){const b=document.getElementById('themebtn');if(b)b.textContent=document.documentElement.dataset.theme==='dark'?'☀️':'🌙';}themeIcon();
</script></body></html>`;}
function landing(){const D=design();const methods=['nagad','rocket','bkash','upay'].filter(k=>settings().methods[k].on);
return layout('Free Auto Payment Gateway',`<div class="wrap">
<div class="hero"><div class="heroGrid"><div>
<span class="badge">⚡ 100% Free • Auto Verification</span>
<h1 style="font-size:clamp(30px,6vw,52px);line-height:1.12;margin:16px 0 10px">${esc(D.heroTitle||settings().tagline)}</h1>
<p class="muted" style="font-size:17px">${esc(D.heroSubtitle)}</p>
<p style="display:flex;gap:10px;flex-wrap:wrap;margin-top:22px"><a class="btn" href="/register">${esc(D.buttonText)}</a><a class="btn btn2" href="/login">Merchant Login</a></p>
<p style="display:flex;gap:8px;flex-wrap:wrap">${methods.map(k=>`<img class="mlogoimg" src="/${k}.png" alt="${k}">`).join('')}</p></div>
<div><img class="heroimg" src="/hero.webp" alt="KS Pay payment gateway"><div class="mockwrap"><div class="mock"><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(settings().logoText||settings().siteName)}</b><b>850 BDT</b></div>
<div class="muted" style="font-size:12px">Trx ID: pay_•••••• &nbsp;•&nbsp; 14m 59s পর মেয়াদ শেষ হবে</div>
<div class="mockGrid">${['nagad','rocket','bkash','upay'].map((k,i)=>`<div class="mockCard${i===2?' sel':''}"><img src="/${k}.png" alt="${k}"><div>${esc(settings().methods[k].label)}</div></div>`).join('')}</div>
<div class="mockPay">850 BDT পেমেন্ট করুন</div><p class="muted" style="text-align:center;font-size:12px">✅ SMS আসলেই auto verify</p></div></div></div>
</div></div>
<div class="stats">
<div class="card stat"><div class="num2">৳0</div><div class="muted">Setup fee</div></div>
<div class="card stat"><div class="num2">0%</div><div class="muted">Percentage cut</div></div>
<div class="card stat"><div class="num2">4+</div><div class="muted">Payment methods</div></div>
<div class="card stat"><div class="num2">24/7</div><div class="muted">Auto verification</div></div></div>
<div id="features" class="grid">${D.features.map(f=>`<div class="card"><h3>${esc(f.title)}</h3><p class="muted">${esc(f.text)}</p></div>`).join('')}</div>
<div class="showgrid">
<figure class="card showcard" style="margin:0"><img src="/dashboard.webp" alt="KS Pay merchant dashboard" loading="lazy"><figcaption><h3>🧾 সুন্দর Merchant Dashboard</h3><p class="muted">Balance, payment, API key আর সব transaction এক জায়গায় সহজে দেখুন।</p></figcaption></figure>
<figure class="card showcard" style="margin:0"><img src="/shop.webp" alt="বাংলাদেশি online shop-এ KS Pay" loading="lazy"><figcaption><h3>🛍️ আপনার Shop-এর জন্যই তৈরি</h3><p class="muted">Game top-up, online shop বা যেকোনো website-এ নিজের নামে auto payment নিন।</p></figcaption></figure>
</div>
<div id="how"><h2 style="text-align:center">কীভাবে কাজ করে?</h2><div class="grid">
<div class="card"><div class="stepN">1</div><h3>Account খুলুন</h3><p class="muted">Free register করে নিজের bKash/Nagad/Rocket নম্বর বসান, API key নিন।</p></div>
<div class="card"><div class="stepN">2</div><h3>Site-এ লাগান</h3><p class="muted">API দিয়ে payment create করুন, customer KS Pay checkout-এ Send Money করবে।</p></div>
<div class="card"><div class="stepN">3</div><h3>Auto confirm</h3><p class="muted">SMS app payment SMS পাঠালেই TrxID match, webhook-এ আপনার site auto update।</p></div></div></div>
<div class="showgrid">
<figure class="card showcard" style="margin:0"><img src="/secure.webp" alt="KS Pay secure mobile payment" loading="lazy"><figcaption><h3>🔒 নিরাপদ Auto Verification</h3><p class="muted">Amount, TrxID আর sender match হলেই confirm — duplicate TrxID একবারই credit হবে।</p></figcaption></figure>
<figure class="card showcard" style="margin:0"><img src="/api.webp" alt="KS Pay API developer integration" loading="lazy"><figcaption><h3>🔌 সহজ API + Webhook</h3><p class="muted">Developer-রা কয়েক লাইন code-এই payment create আর signed webhook চালু করতে পারবে।</p></figcaption></figure>
</div>
<div id="pricing" class="card" style="text-align:center"><h2>Pricing</h2><div class="big">৳0</div><p class="muted">Free — কোনো setup fee নাই, percentage cut নাই।</p><a class="btn" href="/register">${esc(D.buttonText)}</a></div>
<div id="faq"><h2 style="text-align:center">সাধারণ প্রশ্ন</h2>
<details class="card"><summary>টাকা কার নম্বরে যাবে?</summary><p class="muted">সরাসরি আপনার নিজের bKash/Nagad/Rocket/Upay নম্বরে। KS Pay টাকা ধরে না।</p></details>
<details class="card"><summary>Auto verify কীভাবে হয়?</summary><p class="muted">আপনার ফোনের KS Pay SMS app payment SMS server-এ পাঠায়, amount + TrxID + sender match হলেই payment completed হয়।</p></details>
<details class="card"><summary>কোনো fee আছে?</summary><p class="muted">না, KS Pay free — setup fee বা percentage cut নাই।</p></details>
<details class="card"><summary>যেকোনো website-এ লাগানো যাবে?</summary><p class="muted">হ্যাঁ, REST API + HMAC-signed webhook দিয়ে যেকোনো site-এ integration করা যায়।</p></details></div>
</div>`);}
function passField(id,label,autocomplete){
return `<label for="${id}">${label}</label><div class="passwrap"><input id="${id}" type="password" autocomplete="${autocomplete}" required minlength="6"><button type="button" class="passtoggle" onclick="togglePass('${id}',this)" aria-label="Password দেখুন" title="Password দেখুন / লুকান">👁️</button></div>`;}
function authLinks(active){
const item=(href,text,key)=>active===key?`<b>${text}</b>`:`<a href="${href}">${text}</a>`;
return `<div class="authlinks">${item('/login','🔐 Login','login')}${item('/register','📝 Register','register')}${item('/forgot','❓ Forgot Password','forgot')}</div>`;}
function authPage(mode){const reg=mode==='register';return layout(reg?'Register':'Login',`<div class="wrap" style="max-width:460px"><div class="card"><h2>${reg?'📝 Merchant Register':'🔐 Merchant Login'}</h2>
<form onsubmit="go(event)">
${reg?'<label for="name">Your Name</label><input id="name" autocomplete="name"><label for="store">Store Name</label><input id="store" placeholder="FIRE DIAMOND BD">':''}
<label for="email">Email</label><input id="email" type="email" autocomplete="email" required>
${passField('pass','Password',reg?'new-password':'current-password')}
${reg?'<p class="muted">কমপক্ষে 6 অক্ষরের password দিন।</p>':'<label class="checkrow"><input type="checkbox" id="remember" checked> Remember me — 30 দিন login থাকবে</label>'}
<button class="btn" type="submit" style="width:100%">${reg?'Register':'Login'}</button></form><p id="msg" aria-live="polite"></p>
${reg?'<p class="muted">Account আছে? <a href="/login"><b>Login করুন</b></a></p>':'<p class="muted">Account নাই? <a href="/register"><b>Register করুন</b></a> &nbsp;•&nbsp; Password ভুলে গেছেন? <a href="/forgot"><b>Forgot Password</b></a></p>'}
${authLinks(mode)}</div></div>
<script>async function go(ev){ev.preventDefault();const b={email:email.value,password:pass.value};${reg?"b.name=name.value;b.store=store.value;":"b.remember=document.getElementById('remember').checked;"}
msg.textContent='অপেক্ষা করুন…';
try{const r=await fetch('/api/auth/${mode}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();
if(r.ok){if(d.device_key)alert('আপনার SMS Device Key (একবারই দেখাবে, save করুন): '+d.device_key);location.href='/dashboard';}
else msg.innerHTML='<span class=bad>'+(d.error||'হয়নি, আবার চেষ্টা করুন')+'</span>';}
catch(e){msg.innerHTML='<span class=bad>Server-এ connect হয়নি, আবার চেষ্টা করুন</span>';}}</script>`);}
function forgotPage(){return layout('Forgot Password',`<div class="wrap" style="max-width:460px"><div class="card"><h2>❓ Forgot Password</h2>
<p class="muted">Account-এর email দিন। Email reset চালু থাকলে password বদলানোর link পাঠানো হবে (1 ঘণ্টা পর্যন্ত কাজ করবে)।</p>
<form onsubmit="go(event)"><label for="email">Email</label><input id="email" type="email" autocomplete="email" required>
<button class="btn" type="submit" style="width:100%">Reset Link পাঠান</button></form><p id="msg" aria-live="polite"></p>
${authLinks('forgot')}</div></div>
<script>async function go(ev){ev.preventDefault();msg.textContent='অপেক্ষা করুন…';
try{const r=await fetch('/api/auth/forgot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email.value})});const d=await r.json();
msg.innerHTML='<span class="'+(r.ok?'ok':'bad')+'">'+(d.message||d.error||'হয়নি, আবার চেষ্টা করুন')+'</span>';}
catch(e){msg.innerHTML='<span class=bad>Server-এ connect হয়নি, আবার চেষ্টা করুন</span>';}}</script>`);}
function resetPage(){return layout('Reset Password',`<div class="wrap" style="max-width:460px"><div class="card"><h2>🔑 নতুন Password দিন</h2>
<form onsubmit="go(event)">${passField('pass','নতুন Password','new-password')}${passField('pass2','নতুন Password আবার দিন','new-password')}
<button class="btn" type="submit" style="width:100%">Password বদলান</button></form><p id="msg" aria-live="polite"></p>
${authLinks('forgot')}</div></div>
<script>const token=new URLSearchParams(location.search).get('token')||'';
if(!token)msg.innerHTML='<span class=bad>Reset link ঠিক নাই। <a href="/forgot">আবার Forgot Password করুন</a></span>';
async function go(ev){ev.preventDefault();
if(pass.value.length<6){msg.innerHTML='<span class=bad>কমপক্ষে 6 অক্ষরের password দিন</span>';return;}
if(pass.value!==pass2.value){msg.innerHTML='<span class=bad>দুইটা password মিলছে না</span>';return;}
msg.textContent='অপেক্ষা করুন…';
try{const r=await fetch('/api/auth/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token,password:pass.value})});const d=await r.json();
if(r.ok){msg.innerHTML='<span class=ok>'+d.message+'</span>';setTimeout(()=>location.href='/login',1200);}
else msg.innerHTML='<span class=bad>'+(d.error||'হয়নি, আবার চেষ্টা করুন')+'</span>';}
catch(e){msg.innerHTML='<span class=bad>Server-এ connect হয়নি, আবার চেষ্টা করুন</span>';}}</script>`);}
function dashboardPage(){return layout('Dashboard',`<div class="wrap"><h2>Merchant Dashboard</h2><div id="app"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>
<script>
let M=null;
async function load(){try{const r=await fetch('/api/dashboard');if(!r.ok){location.href='/login';return;}const d=await r.json();M=d.merchant;render(d);filterTx();fillSnippets();}catch(e){app.innerHTML='<div class=card><h3>Dashboard load হয়নি</h3><p class=muted>'+e.message+'</p><button class=btn onclick=load()>আবার চেষ্টা করুন</button></div>';}}
function render(d){const m=d.merchant;window._tx=d.payments;app.innerHTML=\`
<div class="grid"><div class="card"><div class="muted">Balance (verified)</div><div class="big">৳\${m.balance}</div><div>\${m.store} • \${m.email}</div></div>
<div class="card"><div class="muted">Payments</div><div class="big">\${d.payments.length}</div><div class="ok">Completed: \${d.payments.filter(p=>p.status==='completed').length}</div></div></div>
<div class="card"><h3>Payment Methods (নিজের নম্বর)</h3>\${Object.keys(m.methods).map(k=>\`<div class="methodhead"><img src="/\${k}.png" alt="\${k}"><label style="text-transform:capitalize;font-weight:700;margin:0">\${k}</label></div><input id="num_\${k}" value="\${m.methods[k].number||''}" placeholder="01XXXXXXXXX"><button type="button" class="copybtn" onclick="copyText(document.getElementById('num_\${k}').value,this)">📋 নম্বর Copy</button><div class="methodrow"><label><input type="checkbox" id="on_\${k}" \${m.methods[k].on?'checked':''}> On</label><span class="muted">\${k} চালু/বন্ধ</span></div>\`).join('')}
<button class="btn" onclick="saveMethods()">Save Methods</button></div>
<div class="card"><h3>API Keys</h3><div id="keys">\${m.apiKeys.map(k=>\`<p><code>\${k.prefix}…</code> \${k.revoked?'<span class=bad>revoked</span>':'<span class=ok>active</span>'} \${k.revoked?'':'<button class="btn btn2" onclick="revokeKey(\\''+k.id+'\\')">Revoke</button>'}</p>\`).join('')||'<p class=muted>কোনো key নাই</p>'}</div>
<input id="custom_key" placeholder="নিজের API Key বসান (optional, 24+ অক্ষর)"><button class="btn" onclick="newKey()">New API Key</button><p id="newkey"></p></div>
<div class="card"><h3>Webhook</h3><label>Webhook URL</label><input id="wh" value="\${m.webhookUrl||''}" placeholder="https://yoursite.com/kspay-webhook">
<label>Webhook Secret (signature verify-এর জন্য)</label><input class="copyselect" value="\${m.webhookSecret}" readonly title="Tap করলে select হবে"><button class="copybtn" data-copy="\${m.webhookSecret}" onclick="copyText(this.dataset.copy,this)">📋 Copy Secret</button>
<input id="custom_secret" placeholder="নিজের Webhook Secret বসান (optional, 24+ অক্ষর)"><button class="btn" onclick="saveWebhook()">Save Webhook</button></div>
<div class="card"><h3>🔌 অন্য Site-এ KS Pay Add করুন (Integration)</h3>
<p class="muted">যেকোনো website-এ এই একই Auto Payment system বসাতে পারবেন: উপরে API Key বানান, Webhook URL বসান, তারপর নিচের code আপনার site-এর server-এ বসান। Customer KS Pay checkout-এ bKash/Nagad/Rocket/Upay দিয়ে pay করবে, payment complete হইলে আপনার site-এ webhook যাবে।</p>
<label>Payment Link বানান (code ছাড়াই share করা যাবে)</label>
<input id="pl_amount" type="number" min="1" placeholder="Amount (BDT) যেমন: 100">
<input id="pl_order" placeholder="Order ID (optional) যেমন: ORD-1001">
<button class="btn" onclick="makeLink()">Payment Link বানান</button><p id="pl_out"></p>
<label>Server code (Node.js) — API Key আপনার server-এ রাখুন, browser-এ না</label>
<textarea id="snip_create" rows="9" readonly style="width:100%"></textarea>
<button class="copybtn" onclick="copyText(document.getElementById('snip_create').value,this)">📋 Code Copy</button>
<label>Webhook (payment complete হইলে আপনার site-এ যাবে)</label>
<textarea id="snip_hook" rows="7" readonly style="width:100%"></textarea>
<button class="copybtn" onclick="copyText(document.getElementById('snip_hook').value,this)">📋 Webhook Info Copy</button>
<p class="muted">Payment check: GET /api/v1/payments/{payment_id} (Authorization: Bearer API_KEY)</p></div>
<div class="card"><h3>SMS Device</h3><p class="muted">Android SMS app-এ এই server URL আর device key বসান। Key হারালে নতুন বানান (পুরনো বন্ধ হয়ে যাবে)।</p>
<input id="custom_dev" placeholder="নিজের Device Key বসান (optional, 16+ অক্ষর)"><button class="btn" onclick="regenDevice()">New Device Key</button><p id="devkey"></p></div>
<div class="card"><h3>Transactions</h3>
<input id="txq" placeholder="🔍 Search ID / order / TrxID / amount" oninput="filterTx()">
<select id="txs" onchange="filterTx()"><option value="">সব Status</option><option>completed</option><option>pending</option><option>expired</option><option>failed</option></select>
<div id="txlist"></div></div>
<p><button class="btn btn2" onclick="logout()">Logout</button></p>\`;}
window._tx=[];
function filterTx(){const q=((document.getElementById('txq')||{}).value||'').toLowerCase(),st=(document.getElementById('txs')||{}).value||'';
const list=(window._tx||[]).filter(p=>(!st||p.status===st)&&(!q||JSON.stringify(p).toLowerCase().includes(q)));
document.getElementById('txlist').innerHTML='<div class=tablewrap><table><tr><th>Payment</th><th>Order</th><th>Amount</th><th>Status</th><th>TrxID</th></tr>'
+list.map(p=>'<tr><td><code class=copyselect>'+p.id+'</code> <button class=copybtn data-copy="'+p.id+'" onclick="copyText(this.dataset.copy,this)">📋</button></td><td>'+(p.orderId||'')+'</td><td>৳'+p.amount+'</td><td>'+p.status+'</td><td>'+(p.trxid||'')+'</td></tr>').join('')
+'</table></div><p class=muted>'+list.length+' transactions</p>';}
async function saveMethods(){const methods={};Object.keys(M.methods).forEach(k=>methods[k]={number:document.getElementById('num_'+k).value.trim(),on:document.getElementById('on_'+k).checked});
await fetch('/api/methods',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({methods})});toast('Saved ✅');load();}
async function newKey(){const ck=document.getElementById('custom_key').value.trim();const r=await fetch('/api/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:ck})});const d=await r.json();newkey.innerHTML='নতুন API Key (একবারই দেখাবে): <code class=copyselect>'+d.api_key+'</code> <button class=copybtn data-copy="'+d.api_key+'" onclick="copyText(this.dataset.copy,this)">📋 Copy</button>';toast('API Key তৈরি ✅');}
async function revokeKey(id){await fetch('/api/keys/'+id,{method:'DELETE'});load();}
async function saveWebhook(){await fetch('/api/webhook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({webhookUrl:wh.value.trim(),webhookSecret:document.getElementById('custom_secret').value.trim()})});toast('Webhook save ✅');}
async function regenDevice(){const r=await fetch('/api/device-key/regen',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:document.getElementById('custom_dev').value.trim()})});const d=await r.json();devkey.innerHTML='Device Key: <code class=copyselect>'+d.device_key+'</code> <button class=copybtn data-copy="'+d.device_key+'" onclick="copyText(this.dataset.copy,this)">📋 Copy</button>';toast('Device Key তৈরি ✅');}
function fillSnippets(){
const o=location.origin;const a=document.getElementById('snip_create'),b=document.getElementById('snip_hook');if(!a||!b)return;
a.value="const r = await fetch('"+o+"/api/v1/payments/create', {\\n  method: 'POST',\\n  headers: { 'Content-Type': 'application/json',\\n    'Authorization': 'Bearer YOUR_API_KEY' },\\n  body: JSON.stringify({ amount: 100, order_id: 'ORD-1001',\\n    redirect_url: 'https://yoursite.com/payment-success',\\n    cancel_url: 'https://yoursite.com/payment-cancel',\\n    webhook_url: 'https://yoursite.com/kspay-webhook' })\\n});\\nconst d = await r.json();\\n// customer-কে এই link-এ পাঠান:\\nlocation.href = d.payment_url;";
b.value="KS Pay payment complete হইলে POST webhook পাঠাবে:\\n{ event: 'payment.completed', payment_id, order_id,\\n  amount, currency: 'BDT', status: 'completed',\\n  trx_id, payment_method, sender_number }\\nHeader: X-KSPay-Signature: sha256=<HMAC-SHA256(raw body, Webhook Secret)>\\nSignature verify করে তবেই order complete করুন।";}
async function makeLink(){const amount=Number(document.getElementById('pl_amount').value);const order_id=document.getElementById('pl_order').value.trim();
if(!amount||amount<1){toast('Amount ঠিক দিন');return;}
const r=await fetch('/api/payment-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount,order_id})});const d=await r.json();
if(!r.ok){toast(d.error||'হয়নি');return;}
document.getElementById('pl_out').innerHTML='Payment Link: <code class=copyselect>'+d.payment_url+'</code> <button class=copybtn data-copy="'+d.payment_url+'" onclick="copyText(this.dataset.copy,this)">📋 Copy</button> <a href="'+d.payment_url+'" target="_blank" rel="noopener">Open</a>';toast('Payment Link তৈরি ✅');}
async function logout(){await fetch('/api/auth/logout',{method:'POST'});location.href='/';}
load();</script>`);}
function checkoutPage(p,m){const S=settings();const effNum=k=>((m.methods[k]&&m.methods[k].number)||S.methods[k].number||'');
const avail=METHODS.filter(k=>S.methods[k].on&&m.methods[k]&&m.methods[k].on&&effNum(k));
const order=['nagad','rocket','bkash'].concat(S.checkout.epsOn&&S.methods.eps.on?['eps']:[]).concat(avail.includes('upay')?['upay']:[]);
const LOGO={nagad:'<img class="brandlogo" src="/nagad.png" alt="Nagad">',rocket:'<img class="brandlogo" src="/rocket.png" alt="Rocket">',bkash:'<img class="brandlogo" src="/bkash.png" alt="bKash">',eps:'<span style="font-size:28px;font-weight:900"><span style="color:#009444">▮</span><span style="color:#ed1c24">EPS</span></span><div style="font-size:7px;letter-spacing:1px;color:#555">EASY PAYMENT SYSTEM</div>',upay:'<img class="brandlogo" src="/upay.png" alt="Upay">'};
const LABEL={nagad:S.methods.nagad.label,rocket:S.methods.rocket.label,bkash:S.methods.bkash.label,eps:S.methods.eps.label,upay:S.methods.upay.label};
const cards=order.map(k=>`<div class="mcard" data-m="${k}" onclick="sel('${k}')"><div class="mlogo">${LOGO[k]}</div><div class="mlabel">${LABEL[k]}</div></div>`).join('');
const initials=esc((m.store||'KS').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase());
return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.store)} — Payment</title><link rel="icon" type="image/webp" href="/logo.webp">
<style>${cssVars()}*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#eef6ff;color:#111}
.box{max-width:560px;margin:18px auto;padding:18px 16px 24px;min-height:calc(100vh - 36px);display:flex;flex-direction:column;background:#fff;border-radius:24px;box-shadow:0 18px 50px rgba(15,23,42,.12)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.merchant{display:flex;gap:10px;align-items:flex-start;min-width:0}
.avatar{width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,var(--primary),var(--accent));color:var(--primary);font-weight:900;display:flex;align-items:center;justify-content:center;flex:none;border:2px solid var(--primary)}
.mname{font-size:19px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.trxid{color:#8a8f98;font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px}
.count{color:#8a8f98;font-size:13px;margin-top:5px}
.amt{font-size:20px;font-weight:900;white-space:nowrap}.amt span{font-size:15px;color:#333}
.tabs{display:flex;gap:10px;margin:18px 0 14px}
.tab{padding:9px 15px;border:1.5px solid #d7dae0;border-radius:10px;font-weight:700;font-size:14px;color:#222;background:#fff;cursor:pointer}
.tab{transition:.25s}.tab.on{border-color:var(--accent);color:var(--primary);background:color-mix(in srgb,var(--accent) 10%,#fff)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.mcard{border:1.5px solid #e3e5ea;border-radius:16px;cursor:pointer;background:#fff;overflow:hidden;transition:.25s;box-shadow:0 8px 24px rgba(76,29,149,.08)}.mcard:hover{transform:translateY(-3px);box-shadow:0 16px 34px rgba(76,29,149,.16)}
.mcard{position:relative}.mcard.sel{border-color:var(--accent);box-shadow:0 12px 28px -14px rgba(124,58,237,.5),0 0 0 1px var(--accent)}.mcard.sel::after{content:'✓';position:absolute;top:8px;right:8px;width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff;font-size:13px;font-weight:900;display:flex;align-items:center;justify-content:center}
.brandlogo{height:34px;max-width:76%;object-fit:contain}.mlogo{min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:10px 6px}
.mlabel{border-top:1px solid #e3e5ea;text-align:center;padding:9px 4px;font-size:13.5px;color:#222}
.pay{width:100%;background:#d7e3f8;color:#5b6b8c;border:0;border-radius:12px;padding:15px;font-size:16px;font-weight:800;margin-top:18px;cursor:pointer}
.pay{transition:.25s}.pay.ready{background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff;box-shadow:0 14px 30px rgba(124,58,237,.32)}.pay:hover{transform:translateY(-2px)}
.cancel{display:block;text-align:center;margin:16px 0 8px;color:#334155;text-decoration:underline;font-size:15px}
.foot{margin-top:auto;padding-top:36px;display:flex;justify-content:space-between;color:#8a8f98;font-size:15px}
.foot b{color:var(--accent)}
input{width:100%;padding:12px;border:1px solid #ccc;border-radius:10px;margin:6px 0 12px}
.muted{color:#666;font-size:13px;text-align:center}.num{font-size:24px;font-weight:900;letter-spacing:1px;text-align:center}
.senderbox{border-radius:0 0 18px 18px;padding:34px 18px 26px;text-align:center;color:#fff;margin:0 -16px}
.senderbox h3{margin:0 0 22px;font-size:20px;line-height:1.45}
.senderbox input{border:0;border-radius:16px;padding:18px;text-align:center;font-size:19px}
.rowbtns{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
.rowbtns button{border:0;border-radius:14px;padding:16px;font-size:16px;font-weight:800;cursor:pointer;background:#eef1f6;color:#333}
.rowbtns button.go{background:linear-gradient(135deg,var(--primary),var(--accent));color:#fff}
.waitbox{border:1px solid #e3e5ea;border-radius:18px;padding:18px;margin-top:16px;background:#fff;box-shadow:0 10px 28px rgba(0,0,0,.06)}
.copyrow{display:flex;justify-content:space-between;align-items:center;gap:12px;border:1px solid #e3e5ea;border-radius:14px;padding:14px;margin-top:12px}
.copyrow small{display:block;color:#64748b;font-weight:800;letter-spacing:.4px}.copyrow b{font-size:21px}
.copybtn2{border:1px solid #cbd5e1;background:#fff;border-radius:999px;padding:8px 16px;font-weight:800;color:var(--primary);cursor:pointer}
.waiting{display:flex;justify-content:space-between;background:#eef4ff;border-radius:14px;padding:14px;margin-top:14px;color:#1d4ed8;font-weight:800}
.alert{display:none;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:10px;padding:12px;margin-top:14px;text-align:center;font-weight:700}
</style></head><body><div class="box">
<div class="head"><div class="merchant"><img class="avatar" src="/logo.webp" alt="${initials}" style="object-fit:cover"><div>
<div style="color:#8a8f98;font-size:12px;font-weight:800;letter-spacing:1px">PAYING TO</div><div class="mname">${esc(m.store)}</div><div class="trxid">Trx ID: ${esc(p.id)}</div>
<div class="count" id="timer"></div></div></div>
<div style="text-align:right"><div style="color:#8a8f98;font-size:12px;font-weight:800;letter-spacing:1px">TOTAL DUE</div><div class="amt">${p.amount} BDT</div></div></div>
<div class="tabs"><div class="tab on" onclick="tabSel(this)">▦ সব পদ্ধতি</div><div class="tab" onclick="tabSel(this)">📱 মোবাইল ব্যাংকিং</div></div>
<div id="step1"><div class="grid">${cards}</div>
<div class="alert" id="alert"></div>
<button class="pay" id="paybtn" onclick="toStep2()">${p.amount} BDT পেমেন্ট করুন</button></div>
<div id="step2" style="display:none"><div class="senderbox" id="senderbox"><h3 id="senderTitle"></h3><input id="sender" inputmode="numeric" placeholder="e.g 01XXXXXXXXX"></div>
<div class="rowbtns"><button onclick="backStep1()">Cancel</button><button class="go" onclick="toStep3()">Submit</button></div><p id="msg2" class="muted"></p></div>
<div id="step3" style="display:none"><div class="waitbox"><p>Open your <b id="appName"></b> app, choose <b style="color:#2563eb">Send Money</b>, then send exactly <b style="color:#2563eb">${p.amount} BDT</b>.</p>
<div class="copyrow"><div><small>SEND MONEY TO THIS NUMBER</small><b id="num"></b></div><button class="copybtn2" onclick="copyVal(num.textContent,this)">Copy</button></div>
<div class="copyrow"><div><small>SEND EXACTLY</small><b style="color:#2563eb">${p.amount} BDT</b></div><button class="copybtn2" onclick="copyVal('${p.amount}',this)">Copy</button></div>
<div class="waiting"><span>● Waiting for your payment…</span><span id="waitTimer"></span></div>
<p class="muted">Please wait. Your payment will be verified automatically.<br>Taking too long to verify? <a href="#" onclick="showTrx(event)">Submit Transaction ID</a></p>
<div id="trxbox" style="display:none"><label>ট্রানজেকশন আইডি দিন *</label><input id="trxid" placeholder="যেমন: ABC123XYZ9"><button class="pay ready" onclick="claim()">জমা দিন</button></div>
<p id="msg" class="muted"></p></div></div>
<a class="cancel" href="${esc(p.cancelUrl||'/')}">${esc(S.checkout.cancelText)}</a>
<div class="foot"><span>🎧 ${esc(S.support)}</span><span><b>文</b> বাংলা</span></div></div>
<script>let method=null;const NUMS=${JSON.stringify(Object.fromEntries(avail.map(k=>[k,effNum(k)])))};
const NAMES=${JSON.stringify(LABEL)};
function selectNum(){try{const r=document.createRange();r.selectNodeContents(document.getElementById('num'));
const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);}catch(e){}}
async function copyNumber(btn){const v=document.getElementById('num').textContent.trim();let ok=false;
try{if(navigator.clipboard&&navigator.clipboard.writeText&&window.isSecureContext){await navigator.clipboard.writeText(v);ok=true;}}catch(e){ok=false;}
if(!ok){try{const ta=document.createElement('textarea');ta.value=v;ta.setAttribute('readonly','');
ta.style.position='fixed';ta.style.top='0';ta.style.left='0';ta.style.opacity='0';ta.style.fontSize='16px';
document.body.appendChild(ta);ta.focus();ta.select();ta.setSelectionRange(0,ta.value.length);
ok=document.execCommand('copy');document.body.removeChild(ta);}catch(e){ok=false;}}
if(ok)btn.textContent='Copied ✅';
else{selectNum();btn.textContent='নম্বর select করা আছে — long-press করে Copy করুন';}
setTimeout(()=>btn.textContent='নম্বর Copy করুন',2600);}
function tabSel(el){document.querySelectorAll('.tab').forEach(e=>e.classList.toggle('on',e===el));}
function sel(k){method=k;document.querySelectorAll('.mcard').forEach(e=>e.classList.toggle('sel',e.dataset.m===k));
document.getElementById('paybtn').classList.add('ready');document.getElementById('alert').style.display='none';}
function toStep2(){const a=document.getElementById('alert');
if(!method){a.textContent='আগে payment method বেছে নিন';a.style.display='block';return;}
if(method==='eps'){a.textContent='EPS এখনও চালু হয়নি, অন্য পদ্ধতিতে পেমেন্ট করুন';a.style.display='block';return;}
if(!NUMS[method]){a.textContent='এই পদ্ধতি এখনও চালু হয়নি, অন্য পদ্ধতিতে পেমেন্ট করুন';a.style.display='block';return;}
step1.style.display='none';step2.style.display='block';
const COLORS={bkash:'#e2136e',nagad:'#f6921e',rocket:'#8c3494',upay:'#00a651',eps:'#009444'};
senderbox.style.background=COLORS[method]||'#7c3aed';
senderTitle.textContent='Enter the '+NAMES[method].split(' ')[0]+' number you will pay from.';}
function backStep1(){step2.style.display='none';step3.style.display='none';step1.style.display='block';}
function toStep3(){sender.value=sender.value.replace(/[^0-9]/g,'');if(sender.value.length!==11||sender.value.slice(0,2)!=='01'){msg2.textContent='সঠিক 11 ডিজিটের নম্বর দিন';return;}
step2.style.display='none';step3.style.display='block';appName.textContent=NAMES[method].split(' ')[0];num.textContent=NUMS[method];poll();}
function showTrx(e){e.preventDefault();trxbox.style.display='block';}
async function copyVal(v,btn){try{await navigator.clipboard.writeText(v);btn.textContent='Copied ✅';}catch(e){btn.textContent='Long-press copy';}setTimeout(()=>btn.textContent='Copy',2000);}
async function claim(){msg.textContent='যাচাই হচ্ছে…';const r=await fetch('/api/payments/${p.id}/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,sender:sender.value.trim(),trxid:trxid.value.trim()})});
const d=await r.json();msg.textContent=d.message||d.error||'';poll();}
async function poll(){const r=await fetch('/api/payments/${p.id}/status');const d=await r.json();
if(d.status==='completed'){document.querySelector('.box').innerHTML='<h2 style="color:green;text-align:center;margin-top:80px">✅ Payment Successful</h2><p class=muted>Merchant-এ ফিরে যাচ্ছেন…</p>';
setTimeout(()=>{if(d.redirect_url)location.href=d.redirect_url;},1200);return;}
if(d.status==='expired'||d.status==='failed'){msg.textContent='Payment '+d.status;return;}setTimeout(poll,3000);}
function tick(){let left=Math.max(0,Math.floor((${p.expiresAt}-Date.now())/1000));
timer.textContent=Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s পর মেয়াদ শেষ হবে';const wt=document.getElementById('waitTimer');if(wt)wt.textContent=Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s left';}
tick();setInterval(tick,1000);
poll();</script></body></html>`;}
function maintenancePage(){return layout('Maintenance',`<div class="wrap" style="text-align:center;padding-top:80px"><div class="big">🛠️</div><h2>${esc(settings().siteName)} Maintenance</h2><p class="muted">সাময়িকভাবে বন্ধ আছে, একটু পরে আবার চেষ্টা করুন। ${esc(settings().support)}</p></div>`);}
function adminPage(){return layout('Admin',`<div class="wrap"><h2>${esc(settings().siteName)} Admin — সব Control</h2><div id="app">
<div class="card" style="max-width:420px"><label>Admin Password</label><div class="passwrap"><input id="pass" type="password" autocomplete="current-password"><button type="button" class="passtoggle" onclick="togglePass('pass',this)" aria-label="Password দেখুন">👁️</button></div><button class="btn" onclick="login()">Login</button><p id="msg"></p></div></div></div>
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

+'<div class=card><h3>💾 Data Save (backup)</h3><p>'+(D.persistence&&D.persistence.configured?'✅ চালু আছে — deploy/restart-এ data মুছবে না।':'⚠️ চালু নাই — Render-এ KS_DATA_ID আর KS_DATA_KEY (24+ অক্ষর) বসান, নাহলে deploy-এ data মুছে যাবে।')+'</p>'+(D.persistence&&D.persistence.lastPush?'<p class=muted>শেষ save: '+escH(D.persistence.lastPush)+'</p>':'')+(D.persistence&&D.persistence.lastError?'<p class=bad>'+escH(D.persistence.lastError)+'</p>':'')+'</div>'
+designSection(S)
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
+'<label>Webhook Secret</label><input class=copyselect value="'+escH(m.webhookSecret)+'" readonly title="Tap করলে select হবে">'
+'<button class=copybtn data-copy="'+escH(m.webhookSecret)+'" onclick="copyText(this.dataset.copy,this)">📋 Copy Secret</button>'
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
function syncColor(el){const t=document.getElementById(el.dataset.target);if(t)t.value=el.value;}
function colorField(id,label,val){return '<div class=colorrow><div><label>'+label+'</label><input id='+id+'_t type=text data-target="'+id+'" value="'+escH(val)+'" oninput="syncColor(this)"></div><input id='+id+' type=color data-target="'+id+'_t" value="'+escH(val)+'" oninput="syncColor(this)"></div>';}
function designSection(S){const d=S.design||{};
return '<div class=card><h3>🎨 Design — রঙ ও লেখা সব Change করুন</h3>'
+'<p class=muted>Color picker-এ চাপ দিয়ে রঙ বাছুন, অথবা hex code লিখুন। Save করলেই landing, dashboard আর checkout-এ apply হবে।</p>'
+colorField('d_primary','Primary Color (logo / border / link)',d.primary)
+colorField('d_background','Background Color',d.background)
+colorField('d_card','Card Color',d.card)
+colorField('d_button','Button Color',d.button)
+colorField('d_text','Text Color',d.text)
+colorField('d_checkoutAccent','Checkout Accent Color (selected card / pay button)',d.checkoutAccent)
+'<label>Logo Initials (গোল badge-এ)</label><input id=d_logoInitials maxlength=4 value="'+escH(d.logoInitials||'')+'">'
+'<label>Hero Title (landing বড় লেখা)</label><input id=d_heroTitle value="'+escH(d.heroTitle||'')+'">'
+'<label>Hero Subtitle</label><textarea id=d_heroSubtitle rows=3>'+escH(d.heroSubtitle||'')+'</textarea>'
+'<label>Button Text</label><input id=d_buttonText value="'+escH(d.buttonText||'')+'">'
+'<label>Footer Text</label><textarea id=d_footerText rows=3>'+escH(d.footerText||'')+'</textarea>'
+'<h4>Landing Feature লেখা</h4>'
+(d.features||[]).map((f,i)=>'<label>Feature '+(i+1)+' Title</label><input id=df_title_'+i+' value="'+escH(f.title)+'"><label>Feature '+(i+1)+' Text</label><textarea id=df_text_'+i+' rows=2>'+escH(f.text)+'</textarea>').join('')
+'<button class=btn onclick="saveSettings()">🎨 Save Design</button> '
+'<button class="btn btn2" onclick="resetDesign()">Reset Default Design</button> <span id=designmsg></span></div>';}
function collectDesign(){const feats=[];for(let i=0;;i++){const t=document.getElementById('df_title_'+i);if(!t)break;feats.push({title:t.value,text:document.getElementById('df_text_'+i).value});}
return{primary:d_primary_t.value,background:d_background_t.value,card:d_card_t.value,button:d_button_t.value,text:d_text_t.value,checkoutAccent:d_checkoutAccent_t.value,logoInitials:d_logoInitials.value,heroTitle:d_heroTitle.value,heroSubtitle:d_heroSubtitle.value,buttonText:d_buttonText.value,footerText:d_footerText.value,features:feats};}
async function resetDesign(){if(!confirm('Default design-এ ফিরে যাবেন?'))return;const d=await post('/api/admin/design/reset');if(d.ok){load();} }
async function post(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});return r.json();}
async function saveSettings(){const methods={};Object.keys(D.settings.methods).forEach(k=>{methods[k]={label:document.getElementById('ml_'+k).value,on:document.getElementById('mo_'+k).checked,number:k==='eps'?'':document.getElementById('mn_'+k).value.trim()};});
const d=await post('/api/admin/settings',{siteName:s_siteName.value,tagline:s_tagline.value,logoText:s_logoText.value,support:s_support.value,maintenance:s_maintenance.checked,checkout:{epsOn:s_epsOn.checked,expiryMinutes:Number(s_expiry.value)||15,cancelText:s_cancel.value},methods,design:collectDesign()});
setmsg.textContent=d.ok?'Saved ✅':'Error';toast(d.ok?'Saved ✅':'Error');const dm=document.getElementById('designmsg');if(dm)dm.textContent=d.ok?'Design Saved ✅':'Error';if(d.ok)setTimeout(load,600);}
async function toggleMerchant(id){await post('/api/admin/merchants/'+id+'/toggle');load();}
async function saveMerchantMethods(id){const m=D.merchants.find(x=>x.id===id);const methods={};Object.keys(m.methods).forEach(k=>methods[k]={number:document.getElementById('mm_'+id+'_'+k).value.trim(),on:document.getElementById('mmo_'+id+'_'+k).checked});
await post('/api/admin/merchants/'+id+'/methods',{methods});load();}
async function saveMerchantWebhook(id){await post('/api/admin/merchants/'+id+'/webhook',{webhookUrl:document.getElementById('wh_'+id).value.trim()});load();}
async function regenWebhookSecret(id){await post('/api/admin/merchants/'+id+'/webhook-secret/regen');load();}
async function regenDevice(id){const d=await post('/api/admin/merchants/'+id+'/device-key/regen');document.getElementById('out_'+id).innerHTML='New Device Key (একবারই): <code class=copyselect>'+d.device_key+'</code> <button class=copybtn data-copy="'+d.device_key+'" onclick="copyText(this.dataset.copy,this)">📋 Copy</button>';}
async function revokeKey(mid,kid){await post('/api/admin/merchants/'+mid+'/keys/'+kid+'/revoke');load();}
async function act(id,a){await post('/api/admin/payments/'+id+'/'+a);load();}
load();</script>`);}
const server=http.createServer(async(req,res)=>{
try{
const u=new URL(req.url,SITE_URL);const pth=u.pathname;const method=req.method;
if(settings().maintenance&&pth!=='/admin'&&pth!=='/health'&&!pth.startsWith('/api/admin/')&&!['/bkash.png','/nagad.png','/rocket.png','/upay.png','/hero.webp','/logo.webp','/dashboard.webp','/secure.webp','/shop.webp','/api.webp'].includes(pth)){if(pth.startsWith('/api/'))return json(res,503,{status:false,message:'Maintenance চলছে, একটু পরে চেষ্টা করুন'});return html(res,503,maintenancePage());}
if(method==='GET'&&pth==='/')return html(res,200,landing());
if(method==='GET'&&pth==='/register')return html(res,200,authPage('register'));
if(method==='GET'&&pth==='/login')return html(res,200,authPage('login'));
if(method==='GET'&&pth==='/forgot')return html(res,200,forgotPage());
if(method==='GET'&&pth==='/reset')return html(res,200,resetPage());
if(method==='GET'&&pth==='/dashboard')return html(res,200,dashboardPage());
if(method==='GET'&&pth==='/admin')return html(res,200,adminPage());
if(method==='GET'&&pth==='/health')return json(res,200,{ok:true,service:settings().siteName,maintenance:!!settings().maintenance});
if(method==='GET'&&['/bkash.png','/nagad.png','/rocket.png','/upay.png','/hero.webp','/logo.webp','/dashboard.webp','/secure.webp','/shop.webp','/api.webp'].includes(pth)){try{const f=fs.readFileSync(path.join(__dirname,pth.slice(1)));res.writeHead(200,{'Content-Type':pth.endsWith('.webp')?'image/webp':'image/png','Cache-Control':'public,max-age=86400'});return res.end(f);}catch(e){return html(res,404,'not found');}}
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
const remember=!!body.remember;const t=token();
db.sessions[t]={merchantId:mer.id,exp:Date.now()+(remember?30*864e5:12*3600e3)};save();
res.setHeader('Set-Cookie',`kspay_session=${t}; HttpOnly; Path=/; SameSite=Lax${remember?`; Max-Age=${30*86400}`:''}`);
return json(res,200,{ok:true,remember,merchant:publicMerchant(mer)});}
if(method==='POST'&&pth==='/api/auth/logout'){const t=cookies(req).kspay_session;delete db.sessions[t];save();
res.setHeader('Set-Cookie','kspay_session=; HttpOnly; Path=/; Max-Age=0');return json(res,200,{ok:true});}
if(method==='POST'&&pth==='/api/auth/forgot'){
if(!smtpConfigured())return json(res,200,{ok:true,emailConfigured:false,
message:'Password reset email এখন চালু নাই। Admin/support-এ যোগাযোগ করুন: '+settings().support});
const mer=db.merchants.find(x=>x.email===String(body.email||'').trim().toLowerCase());
// Generic reply either way, so this cannot be used to check which emails have accounts.
const generic={ok:true,emailConfigured:true,
message:'এই email-এ account থাকলে password reset link পাঠানো হয়েছে। Inbox/spam check করুন। না আসলে admin/support: '+settings().support};
if(mer&&!mer.disabled&&!(mer.resetRequestedAt&&Date.now()-mer.resetRequestedAt<60e3)){
const raw=token();mer.resetTokenHash=sha(raw);mer.resetExpires=Date.now()+3600e3;mer.resetRequestedAt=Date.now();saveNow();
try{await sendResetEmail(mer.email,SITE_URL+'/reset?token='+raw);}
catch(e){console.error('[KS Pay reset email]',e.message||e);}}
return json(res,200,generic);}
if(method==='POST'&&pth==='/api/auth/reset'){
const raw=String(body.token||''),password=String(body.password||'');
if(!raw||password.length<6)return json(res,400,{error:'Reset link ও কমপক্ষে 6 অক্ষরের নতুন password দিন'});
const h=sha(raw);const mer=db.merchants.find(x=>x.resetTokenHash&&safeEq(x.resetTokenHash,h));
if(!mer||!mer.resetExpires||mer.resetExpires<Date.now()){
if(mer){delete mer.resetTokenHash;delete mer.resetExpires;saveNow();}
return json(res,400,{error:'Reset link ভুল বা মেয়াদ শেষ। আবার Forgot Password করুন।'});}
const hp=hashPass(password);mer.passHash=hp.hash;mer.salt=hp.salt;
delete mer.resetTokenHash;delete mer.resetExpires;delete mer.resetRequestedAt;
Object.keys(db.sessions).forEach(t=>{if(db.sessions[t].merchantId===mer.id)delete db.sessions[t];});
saveNow();return json(res,200,{ok:true,message:'Password বদলানো হয়েছে ✅ এখন নতুন password দিয়ে Login করুন।'});}
// Merchant dashboard APIs
const me0=merchantFromReq(req);const me=(me0&&!me0.disabled)?me0:null;
if(pth.startsWith('/api/')&&!pth.startsWith('/api/v1/')&&!pth.startsWith('/api/auth/')&&!pth.startsWith('/api/admin/')&&pth!=='/api/sms'&&!pth.match(/^\/api\/payments\/[\w-]+\/(claim|status)$/)&&!me)
return json(res,401,{error:'Login করুন'});
if(method==='GET'&&pth==='/api/dashboard')return json(res,200,{merchant:publicMerchant(me),payments:db.payments.filter(x=>x.merchantId===me.id).slice(-100).reverse()});
if(method==='POST'&&pth==='/api/methods'){METHODS.forEach(k=>{if(body.methods&&body.methods[k])me.methods[k]={number:String(body.methods[k].number||'').replace(/\D/g,''),on:!!body.methods[k].on};});saveNow();return json(res,200,{ok:true,methods:me.methods});}
if(method==='POST'&&pth==='/api/keys'){const key=String(body.key||'').trim()||('ksp_live_'+token());if(key.length<24)return json(res,400,{error:'API key কমপক্ষে 24 অক্ষর'});me.apiKeys.push({id:uid('key_'),hash:sha(key),prefix:key.slice(0,16),created:Date.now(),revoked:false});saveNow();return json(res,201,{api_key:key});}
if(method==='DELETE'&&(m=pth.match(/^\/api\/keys\/([\w-]+)$/))){const k=me.apiKeys.find(x=>x.id===m[1]);if(k)k.revoked=true;saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&pth==='/api/webhook'){me.webhookUrl=String(body.webhookUrl||'');if(body.webhookSecret&&String(body.webhookSecret).length>=24)me.webhookSecret=String(body.webhookSecret);saveNow();return json(res,200,{ok:true});}
if(method==='POST'&&pth==='/api/device-key/regen'){const key=String(body.key||'').trim()||('ksp_dev_'+token());if(key.length<16)return json(res,400,{error:'Device key কমপক্ষে 16 অক্ষর'});me.deviceKeyHash=sha(key);saveNow();return json(res,200,{device_key:key});}
if(method==='POST'&&pth==='/api/payment-link'){const amount=Number(body.amount);if(!amount||amount<1||amount>1000000)return json(res,400,{error:'Amount ঠিক দিন (1-1000000)'});
const pay={id:uid('pay_'),merchantId:me.id,amount,orderId:String(body.order_id||'').slice(0,80)||null,customerName:null,customerPhone:null,customerEmail:null,
redirectUrl:String(body.redirect_url||'').slice(0,300)||null,cancelUrl:String(body.cancel_url||'').slice(0,300)||null,webhookUrl:me.webhookUrl||null,status:'pending',method:null,sender:null,trxid:null,created:Date.now(),expiresAt:Date.now()+(settings().checkout.expiryMinutes||15)*60e3,webhookDeliveries:[]};
db.payments.push(pay);saveNow();
return json(res,201,{payment_id:pay.id,payment_url:`${SITE_URL}/pay/${pay.id}`,amount,currency:'BDT',expires_at:new Date(pay.expiresAt).toISOString()});}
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
if(method==='GET'&&pth==='/api/admin/data')return json(res,200,{settings:settings(),merchants:db.merchants.map(publicMerchant),payments:db.payments.slice(-200).reverse(),smsCount:db.sms.length,persistence:persistStatus});
if(method==='POST'&&pth==='/api/admin/settings'){const b=body;db.settings={siteName:String(b.siteName||'KS Pay').slice(0,60),tagline:String(b.tagline||'').slice(0,160),logoText:String(b.logoText||b.siteName||'KS Pay').slice(0,40),support:String(b.support||'সাপোর্ট').slice(0,120),maintenance:!!b.maintenance,design:sanitizeDesign(b.design||db.settings.design),checkout:{epsOn:!!(b.checkout&&b.checkout.epsOn),expiryMinutes:Math.min(120,Math.max(1,Number(b.checkout&&b.checkout.expiryMinutes)||15)),cancelText:String((b.checkout&&b.checkout.cancelText)||'বাতিল করে মার্চেন্টে ফিরে যান').slice(0,120)},methods:{}};
Object.keys(DEFAULT_SETTINGS.methods).forEach(k=>{const v=(b.methods&&b.methods[k])||{};db.settings.methods[k]={label:String(v.label||DEFAULT_SETTINGS.methods[k].label).slice(0,60),on:v.on!==false,number:String(v.number||'').replace(/\D/g,'')};});
saveNow();return json(res,200,{ok:true,settings:db.settings});}
if(method==='POST'&&pth==='/api/admin/design/reset'){db.settings.design=JSON.parse(JSON.stringify(DEFAULT_DESIGN));saveNow();return json(res,200,{ok:true,design:db.settings.design});}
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
loadRemoteDb().finally(()=>server.listen(PORT,()=>console.log(`KS Pay running on ${SITE_URL} (port ${PORT})`)));
