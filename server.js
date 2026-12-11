/**
 * DramaCN — LINE webhook relay for Render.
 * LINE OA continues to call this Render service. The raw signed request is
 * forwarded to the PHP application's line_webhook.php, which handles replies,
 * Flex cards, top-ups, key orders, AI, and notifications.
 *
 * Required Render environment:
 *   LINE_SECRET        Messaging API channel secret
 *   SITE_URL           https://dramacn.talk4fun.net
 *   SITE_WEBHOOK_URL   https://dramacn.talk4fun.net/line_webhook.php (optional; derived from SITE_URL)
 */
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
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function validForwardUrl() {
  try {
    return new URL(FORWARD_URL).protocol === 'https:';
  } catch {
    return false;
  }
}

function verifySignature(raw, signature) {
  if (!SECRET || !signature) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', SECRET).update(raw).digest('base64'),
    'utf8',
  );
  const supplied = Buffer.from(String(signature), 'utf8');
  if (expected.length !== supplied.length) return false;
  return crypto.timingSafeEqual(expected, supplied);
}

async function readRawBody(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      const err = new Error('payload_too_large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function forwardToSite(raw, signature, retryKey, contentType) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FORWARD_TIMEOUT_MS);
  try {
    const headers = {
      'Content-Type': contentType || 'application/json',
      'X-Line-Signature': signature,
      'X-Forwarded-By': 'dramacn-line-webhook-render',
    };
    if (retryKey) headers['X-Line-Retry-Key'] = retryKey;
    const response = await fetch(FORWARD_URL, {
      method: 'POST',
      headers,
      body: raw,
      signal: controller.signal,
    });
    // Do not return the PHP body to LINE; retain only a small excerpt for logs.
    const responseText = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      detail: responseText.slice(0, 300),
    };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';

  if (req.method === 'GET') {
    return json(res, 200, {
      ok: 1,
      service: 'DramaCN LINE Webhook Relay (Render)',
      brand: BRAND,
      secret_set: !!SECRET,
      forward_configured: validForwardUrl(),
      forward_to: FORWARD_URL,
      last_event_at: last.at,
      last_summary: last.summary,
      last_upstream_status: last.upstream_status,
    });
  }

  if (req.method !== 'POST') {
    return json(res, 405, { err: 'method' });
  }

  let raw;
  try {
    raw = await readRawBody(req);
  } catch (err) {
    last = { at: new Date().toISOString(), summary: 'payload_too_large', upstream_status: null };
    return json(res, err.statusCode || 400, { err: err.message || 'invalid_request' });
  }

  const signature = String(req.headers['x-line-signature'] || '');
  if (!SECRET) {
    last = { at: new Date().toISOString(), summary: 'missing_line_secret', upstream_status: null };
    return json(res, 503, { err: 'webhook_not_configured' });
  }
  if (!verifySignature(raw, signature)) {
    last = { at: new Date().toISOString(), summary: 'bad_signature', upstream_status: null };
    return json(res, 401, { err: 'bad_signature' });
  }
  if (!validForwardUrl()) {
    last = { at: new Date().toISOString(), summary: 'invalid_forward_url', upstream_status: null };
    return json(res, 503, { err: 'forward_url_must_be_https' });
  }

  try {
    const result = await forwardToSite(
      raw,
      signature,
      String(req.headers['x-line-retry-key'] || ''),
      String(req.headers['content-type'] || 'application/json'),
    );
    last = {
      at: new Date().toISOString(),
      summary: result.ok ? 'forwarded' : 'site_rejected',
      upstream_status: result.status,
    };
    if (!result.ok) {
      console.error('DramaCN site webhook rejected relay:', result.status, result.detail);
      return json(res, 502, { err: 'site_webhook_failed', upstream_status: result.status });
    }
    return json(res, 200, { ok: 1, forwarded: true });
  } catch (err) {
    last = { at: new Date().toISOString(), summary: 'forward_error', upstream_status: null };
    console.error('DramaCN site webhook relay failed:', err && err.message ? err.message : err);
    return json(res, 502, { err: 'site_webhook_unreachable' });
  }
});

server.listen(PORT, () => {
  console.log('DramaCN LINE webhook relay on :' + PORT);
});
