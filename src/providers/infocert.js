'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { request } = require('../net/http');

const DEFAULTS = {
  baseUrl: 'https://api.infocert.digital/signature/v1',
  tokenUrl: '',
  clientId: '',
  clientSecret: '',
  scope: '',
  applicationId: 'ctu-pct-desktop',
  preferredAuthType: 'OTPS',
  challengeScope: 'sign',
  signatureLevel: 'BASELINE-B',
  packaging: 'ENVELOPING',
  timeoutMs: 60000
};

function merged(config = {}) { return { ...DEFAULTS, ...config }; }
function joinUrl(base, p) { return `${String(base || '').replace(/\/$/, '')}/${String(p || '').replace(/^\//, '')}`; }
function json(data) { return JSON.stringify(data); }
function parseJson(buf, label = 'InfoCert') {
  try { return JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)); }
  catch { throw new Error(`${label}: risposta JSON non valida.`); }
}
function mimeFor(filePath) {
  const n = filePath.toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.xml')) return 'application/xml';
  if (n.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

async function health(config = {}) {
  const c = merged(config);
  try {
    const r = await request(joinUrl(c.baseUrl, '/info'), { timeoutMs: 12000 });
    const data = parseJson(r.body);
    return { ok: true, configured: true, version: data?.build?.version || data?.version || 'InfoCert Sign API raggiungibile' };
  } catch (e) {
    return { ok: false, configured: true, message: e.message };
  }
}

async function accessToken(config = {}) {
  const c = merged(config);
  if (c.accessToken) return c.accessToken;
  if (!c.tokenUrl || !c.clientId || !c.clientSecret) {
    throw new Error('InfoCert: configura token URL, client ID e client secret rilasciati per la Sign API.');
  }
  const body = new URLSearchParams({ grant_type: 'client_credentials', ...(c.scope ? { scope: c.scope } : {}) }).toString();
  const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
  const r = await request(c.tokenUrl, {
    method: 'POST', timeoutMs: 20000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', 'Authorization': `Basic ${basic}` },
    body
  });
  const data = parseJson(r.body, 'InfoCert OAuth');
  if (!data.access_token) throw new Error('InfoCert OAuth: access_token non restituito.');
  return data.access_token;
}

async function api(config, pathname, { method = 'GET', signerId = '', body = null, headers = {} } = {}) {
  const c = merged(config);
  const token = await accessToken(c);
  const r = await request(joinUrl(c.baseUrl, pathname), {
    method,
    timeoutMs: c.timeoutMs,
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(signerId ? { 'X-signer-id': signerId } : {}),
      ...(body != null ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body == null ? null : json(body)
  });
  return parseJson(r.body);
}

async function prepare({ signerId, authType }, config = {}) {
  if (!signerId) throw new Error('InfoCert: inserisci lo User ID / signer ID.');
  const certs = await api(config, '/certificates', { signerId });
  const cert = (Array.isArray(certs) ? certs : []).find(x => x.status === 'active') || certs?.[0];
  const certificateId = cert?.ids?.[0] || cert?.id || cert?.certificateId;
  if (!certificateId) throw new Error('InfoCert: nessun certificato di firma attivo associato al firmatario.');
  const authenticators = await api(config, '/authenticators', { signerId });
  const list = Array.isArray(authenticators) ? authenticators : [];
  const preferred = authType || merged(config).preferredAuthType;
  const auth = list.find(x => x.authType === preferred) || list.find(x => ['OTPS','SMSP','EMAIL'].includes(x.authType)) || list[0];
  if (!auth?.authType) throw new Error('InfoCert: nessun autenticatore disponibile per il certificato.');
  return { certificateId, certificate: cert, authType: auth.authType, authenticators: list };
}

async function challenge({ signerId, authType }, config = {}) {
  const c = merged(config);
  if (!signerId || !authType) throw new Error('InfoCert: firmatario e tipo autenticazione sono obbligatori.');
  return api(c, `/authenticators/${encodeURIComponent(authType)}/challenge`, {
    method: 'POST', signerId,
    body: c.challengeScope ? { scope: c.challengeScope } : {}
  });
}

async function authorize({ signerId, certificateId, authType, transactionId, otp, pin, signaturesNumber }, config = {}) {
  if (!otp) throw new Error('InfoCert: OTP obbligatorio.');
  if (!pin) throw new Error('InfoCert: PIN di firma obbligatorio.');
  const body = { otp, pin, authorizedSignatures: signaturesNumber || 1, ...(transactionId ? { transactionId } : {}) };
  return api(config, `/authenticators/${encodeURIComponent(certificateId)}/${encodeURIComponent(authType)}/authorize`, { method: 'POST', signerId, body });
}

async function signBatch({ files, outputDir, signerId, pin, otp, authType, certificateId: suppliedCertificateId, transactionId: suppliedTransactionId }, config = {}) {
  const c = merged(config);
  if (!Array.isArray(files) || !files.length) return [];
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`File da firmare non trovato: ${f}`);
  fs.mkdirSync(outputDir, { recursive: true });

  const prep = suppliedCertificateId ? { certificateId: suppliedCertificateId, authType: authType || c.preferredAuthType } : await prepare({ signerId, authType }, c);
  let transactionId = suppliedTransactionId || '';
  if (!transactionId) {
    const ch = await challenge({ signerId, authType: prep.authType }, c);
    transactionId = ch.transactionId || '';
  }
  const auth = await authorize({ signerId, certificateId: prep.certificateId, authType: prep.authType, transactionId, otp, pin, signaturesNumber: files.length }, c);
  const sat = auth.sat;
  if (!sat) throw new Error('InfoCert: token di autorizzazione firma (SAT) non restituito.');

  const reqIds = files.map(() => crypto.randomUUID());
  const payload = {
    applicationId: c.applicationId,
    pin,
    authorization: { sat, authorizedSignatures: files.length },
    cadesSignatures: files.map((filePath, i) => ({
      signatureLevel: c.signatureLevel,
      requestId: reqIds[i],
      packaging: c.packaging,
      document: {
        content: fs.readFileSync(filePath).toString('base64'),
        contentType: mimeFor(filePath),
        attachName: path.basename(filePath)
      }
    }))
  };
  const response = await api(c, `/certificates/${encodeURIComponent(prep.certificateId)}/sign`, { method: 'POST', signerId, body: payload, headers: { 'Prefer': 'handling=lenient; wait=75' } });
  const results = response.signatureResult || [];
  if (results.length !== files.length) throw new Error(`InfoCert: ricevuti ${results.length} risultati per ${files.length} documenti.`);

  return results.map((r, i) => {
    if (!r.isOk || !r.signedDocument?.content) {
      throw new Error(`InfoCert: ${r.signatureError?.detail || 'firma non completata'}${r.signatureError?.code ? ` [${r.signatureError.code}]` : ''}`);
    }
    const data = Buffer.from(String(r.signedDocument.content).replace(/\s+/g, ''), 'base64');
    const name = path.basename(files[i]).toLowerCase().endsWith('.p7m') ? path.basename(files[i]) : `${path.basename(files[i])}.p7m`;
    const out = path.join(outputDir, name);
    fs.writeFileSync(out, data);
    return { inputPath: files[i], outputPath: out, status: 'OK', requestId: r.requestId || reqIds[i], provider: 'infocert' };
  });
}

function createSession(baseDir) {
  const dir = path.join(baseDir, 'infocert-sessions', `${Date.now()}-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { health, prepare, challenge, authorize, signBatch, createSession, accessToken };
