#!/usr/bin/env node
const base = process.env.SPYRO_URL || 'http://127.0.0.1:8791';
const checks = [
  ['GET', '/health', (r,b)=> r.ok && (b?.ok === true || b?.status === 'ok' || b?.ready === true || typeof b === 'object')],
  ['GET', '/api/max/status'],
  ['GET', '/api/phone/pair', (r) => r.status === 403], // gated by default
  ['GET', '/api/publish/status'],
  ['GET', '/api/spyro-box/status?url=http://127.0.0.1:4173', (r) => r.status === 200],
];
let failed = 0;
for (const [method, path, okFn] of checks) {
  try {
    const r = await fetch(base + path, { method });
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch { body = text; }
    const ok = okFn ? okFn(r, body) : r.ok;
    console.log(`${ok ? 'OK' : 'FAIL'} ${method} ${path} -> ${r.status}`);
    if (!ok) { failed++; console.log('  body:', typeof body === 'string' ? body.slice(0,160) : JSON.stringify(body).slice(0,160)); }
  } catch (e) {
    failed++; console.log(`FAIL ${method} ${path} -> ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
