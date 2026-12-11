/**
 * DramaCN — LINE Webhook (แยกโฮสต์ สำหรับ Render / Railway)
 * ENV ที่ต้องตั้ง:
 *   LINE_TOKEN   = Channel access token (long-lived) จาก Messaging API
 *   LINE_SECRET  = Channel secret จาก Messaging API (Basic settings)
 *   SITE_URL     = https://dramacn.talk4fun.net  (ลิงก์ในปุ่ม)
 *   BRAND        = DramaCN
 */
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const TOKEN = (process.env.LINE_TOKEN || '').trim();
const SECRET = (process.env.LINE_SECRET || '').trim();
const SITE = (process.env.SITE_URL || 'https://dramacn.talk4fun.net').replace(/\/$/, '');
const BRAND = process.env.BRAND || 'DramaCN';

let last = { at: null, summary: null };

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function verifySignature(raw, sig) {
  if (!SECRET) return true; // เทสโดยไม่ใส่ secret
  if (!sig) return false;
  const hash = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(sig));
  } catch {
    return false;
  }
}

async function lineApi(path, body) {
  if (!TOKEN) return { err: 'no token' };
  const r = await fetch('https://api.line.me' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + TOKEN,
    },
    body: JSON.stringify(body),
  });
  if (r.ok) return { ok: 1 };
  const t = await r.text();
  return { err: t || 'HTTP ' + r.status };
}

function menuFlex() {
  return {
    type: 'flex',
    altText: BRAND + ' เมนู',
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        backgroundColor: '#1a237e',
        contents: [
          { type: 'text', text: BRAND, weight: 'bold', color: '#ffffff', size: 'lg' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        contents: [
          {
            type: 'text',
            text:
              'สวัสดีครับ ยินดีให้บริการ\n\n🟢 สั่งซื้อ / เติมเงิน\n🟡 ปัญหาการใช้งาน แจ้งในแชทนี้ได้\n🔴 ซัพพอร์ตเฉพาะระบบเว็บ',
            wrap: true,
            size: 'sm',
            color: '#333333',
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#06C755',
            action: { type: 'uri', label: 'เปิดเว็บดูซีรีส์', uri: SITE + '/' },
          },
          {
            type: 'button',
            style: 'secondary',
            action: { type: 'uri', label: 'เติมเงิน / ซื้อแพ็ก', uri: SITE + '/#topup' },
          },
        ],
      },
    },
  };
}

async function handleEvents(events) {
  let n = 0;
  const errors = [];
  for (const ev of events || []) {
    const type = ev.type || '';
    if (['delivery', 'read', 'unsend'].includes(type)) continue;
    if (!['follow', 'message', 'postback', 'join'].includes(type)) continue;
    n++;
    const reply = ev.replyToken || '';
    const userId = (ev.source && ev.source.userId) || '';

    const text =
      'สวัสดีครับ ยินดีต้อนรับ ' +
      BRAND +
      '\n\nดูซีรีส์: ' +
      SITE +
      '/\nเติมเงิน: ' +
      SITE +
      '/#topup';

    if (reply) {
      const r = await lineApi('/v2/bot/message/reply', {
        replyToken: reply,
        messages: [{ type: 'text', text }],
      });
      if (r.err) errors.push('reply:' + r.err);
    }
    if (userId) {
      const r2 = await lineApi('/v2/bot/message/push', {
        to: userId,
        messages: [menuFlex()],
      });
      if (r2.err) errors.push('push:' + r2.err);
    }
  }
  return { n, errors };
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';

  if (req.method === 'GET') {
    return json(res, 200, {
      ok: 1,
      service: 'DramaCN LINE Webhook (Render)',
      token_set: !!TOKEN,
      secret_set: !!SECRET,
      site: SITE,
      last_event_at: last.at,
      last_summary: last.summary,
    });
  }

  if (req.method !== 'POST') {
    return json(res, 405, { err: 'method' });
  }

  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const sig = req.headers['x-line-signature'] || '';

  if (!verifySignature(raw, sig)) {
    last = { at: new Date().toISOString(), summary: 'bad_signature' };
    return json(res, 200, { err: 'bad signature' });
  }

  let body;
  try {
    body = JSON.parse(raw.toString('utf8') || '{}');
  } catch {
    last = { at: new Date().toISOString(), summary: 'bad_json' };
    return json(res, 200, {});
  }

  const result = await handleEvents(body.events);
  last = {
    at: new Date().toISOString(),
    summary: result.n ? 'handled_' + result.n : 'no_events',
    errors: result.errors,
  };
  return json(res, 200, {});
});

server.listen(PORT, () => {
  console.log('DramaCN LINE webhook on :' + PORT);
});
