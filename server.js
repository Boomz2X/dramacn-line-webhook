const http=require('http');
const crypto=require('crypto');
const PORT=process.env.PORT||3000;
const SECRET=(process.env.LINE_SECRET||'').trim();
const SITE=(process.env.SITE_URL||'https://dramacn.talk4fun.net').replace(/\/$/,'');
const TARGET=(process.env.SITE_WEBHOOK_URL||SITE+'/line_webhook.php').trim();
const BRAND=(process.env.BRAND||'DramaCN').trim();
let last={at:null,summary:null,upstream_status:null};
const out=(r,c,o)=>{r.writeHead(c,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});r.end(JSON.stringify(o));};
const valid=()=>{try{return new URL(TARGET).protocol==='https:';}catch{return false;}};
const sig=(b)=>crypto.createHmac('sha256',SECRET).update(b).digest('base64');
const verify=(b,s)=>{if(!SECRET||!s)return false;const a=Buffer.from(sig(b)),z=Buffer.from(String(s));return a.length===z.length&&crypto.timingSafeEqual(a,z);};
const b64url=b=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function body(req){const a=[];let n=0;for await(const x of req){n+=x.length;if(n>2*1024*1024)throw Object.assign(new Error('payload_too_large'),{statusCode:413});a.push(x);}return Buffer.concat(a);}
async function ask(url,method,headers,b){const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),25000);try{const r=await fetch(url,{method,headers,body:b,signal:ac.signal});return {ok:r.ok,status:r.status,detail:(await r.text()).slice(0,300)};}finally{clearTimeout(tm);}}
async function forward(b,s,retry,ct){const h={'Content-Type':ct||'application/json','X-Line-Signature':s,'X-Forwarded-By':'dramacn-line-webhook-render'};if(retry)h['X-Line-Retry-Key']=retry;try{const p=await ask(TARGET,'POST',h,b);if(p.ok)return {...p,mode:'post'};console.error('POST rejected',p.status,p.detail);}catch(e){console.error('POST failed',e.message||e);}const u=new URL(TARGET);u.searchParams.set('render_payload',b64url(b));u.searchParams.set('render_sig',sig(b));if(retry)u.searchParams.set('render_retry_key',retry);const g=await ask(u,'GET',{'X-Forwarded-By':'dramacn-line-webhook-render'},null);return {...g,mode:'get'};}
const server=http.createServer(async(req,res)=>{if(req.method==='GET')return out(res,200,{ok:1,service:'DramaCN LINE Webhook Relay (Render)',brand:BRAND,secret_set:!!SECRET,forward_configured:valid(),forward_to:TARGET,last_event_at:last.at,last_summary:last.summary,last_upstream_status:last.upstream_status});if(req.method!=='POST')return out(res,405,{err:'method'});let b;try{b=await body(req);}catch(e){last={at:new Date().toISOString(),summary:'payload_too_large',upstream_status:null};return out(res,e.statusCode||400,{err:e.message});}const s=String(req.headers['x-line-signature']||'');if(!SECRET)return out(res,503,{err:'webhook_not_configured'});if(!verify(b,s)){last={at:new Date().toISOString(),summary:'bad_signature',upstream_status:null};return out(res,401,{err:'bad_signature'});}if(!valid())return out(res,503,{err:'forward_url_must_be_https'});try{const x=await forward(b,s,String(req.headers['x-line-retry-key']||''),String(req.headers['content-type']||'application/json'));last={at:new Date().toISOString(),summary:x.ok?'forwarded_'+x.mode:'site_rejected',upstream_status:x.status};if(!x.ok)return out(res,502,{err:'site_webhook_failed',upstream_status:x.status});return out(res,200,{ok:1,forwarded:x.mode});}catch(e){last={at:new Date().toISOString(),summary:'forward_error',upstream_status:null};return out(res,502,{err:'site_webhook_unreachable'});}});
server.listen(PORT,()=>console.log('DramaCN LINE webhook relay on :'+PORT));
