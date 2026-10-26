'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { request } = require('../net/http');

const DEFAULTS = {
  baseUrl: '',
  hashAlgorithm: 'SHA256',
  level: 'B',
  withTimestamp: false,
  detached: false,
  timeoutMs: 60000
};
function merged(config = {}) { return { ...DEFAULTS, ...config }; }
function joinUrl(base, p) { return `${String(base || '').replace(/\/$/, '')}/${String(p || '').replace(/^\//, '')}`; }
function parseJsonOrText(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
  try { return JSON.parse(text); } catch { return text.replace(/^"|"$/g, ''); }
}
async function postJson(c, p, payload) {
  const r = await request(joinUrl(c.baseUrl, p), {
    method: 'POST', timeoutMs: c.timeoutMs,
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrText(r.body);
}
function multipart(parts) {
  const boundary = `----CTUPCT${crypto.randomBytes(12).toString('hex')}`;
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'));
    if (part.file) {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.contentType || 'application/octet-stream'}\r\n\r\n`, 'utf8'));
      chunks.push(part.value);
      chunks.push(Buffer.from('\r\n'));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(part.value)}\r\n`, 'utf8'));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { boundary, body: Buffer.concat(chunks) };
}

async function health(config = {}) {
  const c = merged(config);
  if (!c.baseUrl) return { ok: false, configured: false, message: 'Endpoint Namirial SWS REST non configurato.' };
  try {
    const u = new URL(c.baseUrl);
    return { ok: true, configured: true, version: `SWS REST · ${u.host}` };
  } catch { return { ok: false, configured: true, message: 'Endpoint Namirial SWS non valido.' }; }
}

async function listOtps({ username }, config = {}) {
  const c = merged(config);
  if (!c.baseUrl) throw new Error('Namirial: endpoint SWS REST non configurato.');
  if (!username) throw new Error('Namirial: username dispositivo (RHI…) obbligatorio.');
  const data = await postJson(c, '/enquiry/otps', { credentials: { username } });
  return Array.isArray(data) ? data : (data?.otps || []);
}

async function sendOtpBySms({ username }, config = {}) {
  const c = merged(config);
  await postJson(c, '/sign/sendOtpBySMS', { credentials: { username } });
  return { ok: true };
}

async function openSession({ username, password, otp, idOtp = -1 }, config = {}) {
  const c = merged(config);
  if (!username || !password || !otp) throw new Error('Namirial: username, PIN/password e OTP sono obbligatori.');
  const data = await postJson(c, '/sign/openSession', { credentials: { username, password, otp, idOtp: Number(idOtp ?? -1) } });
  const sessionKey = typeof data === 'string' ? data : (data?.sessionKey || data?.return || data?.value);
  if (!sessionKey) throw new Error('Namirial: sessionKey non restituita.');
  return sessionKey;
}

async function signOne(filePath, outputPath, { username, password, sessionKey, idOtp = -1 }, config) {
  const c = merged(config);
  const m = multipart([
    { name: 'credentials', value: { username, password, idOtp: Number(idOtp ?? -1), sessionKey } },
    { name: 'cadesPreferences', value: { hashAlgorithm: c.hashAlgorithm, level: c.level, withTimestamp: !!c.withTimestamp, detached: !!c.detached, outputBase64Encoded: false } },
    { name: 'buffer', file: true, filename: path.basename(filePath), value: fs.readFileSync(filePath), contentType: 'application/octet-stream' }
  ]);
  const r = await request(joinUrl(c.baseUrl, '/sign/signCades'), {
    method: 'POST', timeoutMs: c.timeoutMs,
    headers: { 'Content-Type': `multipart/form-data; boundary=${m.boundary}`, 'Accept': 'application/octet-stream, application/json' },
    body: m.body
  });
  let data = r.body;
  const ct = String(r.headers['content-type'] || '');
  if (ct.includes('application/json')) {
    const parsed = parseJsonOrText(data);
    if (typeof parsed === 'string') data = Buffer.from(parsed.replace(/\s+/g,''), 'base64');
    else {
      const b64 = parsed?.content || parsed?.buffer || parsed?.signedDocument || parsed?.data;
      if (!b64) throw new Error('Namirial: risposta di firma senza contenuto.');
      data = Buffer.from(String(b64).replace(/\s+/g,''), 'base64');
    }
  }
  if (!data.length) throw new Error(`Namirial: firma vuota per ${path.basename(filePath)}.`);
  fs.writeFileSync(outputPath, data);
}

async function signBatch({ files, outputDir, username, password, otp, idOtp = -1 }, config = {}) {
  const c = merged(config);
  if (!c.baseUrl) throw new Error('Namirial: endpoint SWS REST non configurato.');
  if (!Array.isArray(files) || !files.length) return [];
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`File da firmare non trovato: ${f}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const sessionKey = await openSession({ username, password, otp, idOtp }, c);
  const out = [];
  for (const f of files) {
    const name = path.basename(f).toLowerCase().endsWith('.p7m') ? path.basename(f) : `${path.basename(f)}.p7m`;
    const outputPath = path.join(outputDir, name);
    await signOne(f, outputPath, { username, password, sessionKey, idOtp }, c);
    out.push({ inputPath: f, outputPath, status: 'OK', provider: 'namirial' });
  }
  return out;
}

function createSession(baseDir) {
  const dir = path.join(baseDir, 'namirial-sessions', `${Date.now()}-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { health, listOtps, sendOtpBySms, openSession, signBatch, createSession };
