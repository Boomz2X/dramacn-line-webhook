const http = require('http');

const crypto = require('crypto');



const PORT = process.env.PORT || 3000;

const SECRET = (process.env.LINE_SECRET || '').trim();

const SITE = (process.env.SITE_URL || 'https://dramacn.talk4fun.net').replace(/\/$/, '');

const FORWARD_URL = (process.env.SITE_WEBHOOK_URL || SITE + '/line_webhook.php').trim();

const BRAND = (process.env.BRAND || 'DramaCN').trim();

const MAX_BODY_BYTES = 2 * 1024 * 1024;

const FORWARD_TIMEOUT_MS = 25000;



let last = { at: null, summary: null, upstream_status: null };



function json(res, code, obj) {
  
  const body = JSON.stringify(obj);
  
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  
  res.end(body);
  
}

function validForwardUrl() {
  
  try { return new URL(FORWARD_URL).protocol === 'https:'; } catch { return false; }
  
}

function verifySignature(raw, signature) {
  
  if (!SECRET || !signature) return false;
  
  const expected = Buffer.from(crypto.createHmac('sha256', SECRET).update(raw).digest('base64'), 'utf8');
  
  const supplied = Buffer.from(String(signature), 'utf8');
  
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
  
}

async function readRawBody(req) {
  
  const chunks = [];
  
  let length = 0;
  
  for await (const chunk of req) {
    
    length += chunk.length;
    
    if (length > MAX_BODY_BYTES) { const err = new Error('payload_too_large'); err.statusCode = 413; throw err; }
    
    chunks.push(chunk);
    
  }
  
  return Buffer.concat(chunks);
  
}

function base64url(raw) {
  
  return Buffer.from(raw).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  
}

async function requestSite(options) {
  
  const controller = new AbortController();
  
  const timer = setTimeout(() => controller.abort(), FORWARD_TIMEOUT_MS);
  
  try {
    
    const response = await fetch(options.url, { method: options.method, headers: options.headers || {}, body: options.body, signal: controller.signal });
    
    const responseText = await response.text();
    
    return { ok: response.ok, status: response.status, detail: responseText.slice(0, 300) };
    
  } finally { clearTimeout(timer); }
  
}

async function forwardToSite(raw, signature, retryKey, contentType) {
  
  const headers = { 'Content-Type': contentType || 'application/json', 'X-Line-Signature': signature, 'X-Forwarded-By': 'dramacn-line-webhook-render' };
  
  if (retryKey) headers['X-Line-Retry-Key'] = retryKey;
  
  try {
    
    const post = await requestSite({ url: FORWARD_URL, method: 'POST', headers, body: raw });
    
    if (post.ok) return { ...post, mode: 'post' };
    
    console.error('POST rejected:', post.status, post.detail);
    
  } catch (err) { console.error('POST failed:', err && err.message ? err.message : err); }
  
  const fallback = new URL(FORWARD_URL);
  
  fallback.searchParams.set('render_payload', base64url(raw));
  
  fallback.searchParams.set('render_sig', crypto.createHmac('sha256', SECRET).update(raw).digest('base64'));
  
  if (retryKey) fallback.searchParams.set('render_retry_key', retryKey);
  
  const getHeaders = { 'X-Forwarded-By': 'dramacn-line-webhook-render', 'X-Line-Signature': signature };
  
  if (retryKey) getHeaders['X-Line-Retry-Key'] = retryKey;
  
  const get = await requestSite({ url: fallback.toString(), method: 'GET', headers: getHeaders });
  
  return { ...get, mode: 'get' };
  
}

const server = http.createServer(async (req, res) => {
  
  if (req.method === 'GET') return json(res, 200, { ok: 1, service: 'DramaCN LINE Webhook Relay (Render)














































