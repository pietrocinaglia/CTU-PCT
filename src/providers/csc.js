'use strict';

const { request } = require('../net/http');

function join(base, endpoint) {
  return `${String(base || '').replace(/\/$/, '')}/${String(endpoint || '').replace(/^\//, '')}`;
}

async function call(baseUrl, endpoint, { accessToken = '', body = {}, timeoutMs = 60000 } = {}) {
  if (!baseUrl) throw new Error('CSC: API base URL non configurato.');
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const res = await request(join(baseUrl, endpoint), {
    method: 'POST',
    timeoutMs,
    headers,
    body: JSON.stringify(body || {})
  });
  const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body || '');
  try { return JSON.parse(text || '{}'); }
  catch { throw new Error(`CSC: risposta non JSON da ${endpoint}.`); }
}

async function info(config = {}) {
  const data = await call(config.baseUrl, 'info', { accessToken: config.accessToken, body: config.lang ? { lang: config.lang } : {}, timeoutMs: config.timeoutMs });
  return { ok: true, standard: 'CSC', version: data.specs || data.version || data.apiVersion || '2.x', data };
}

function credentialsList(payload, config = {}) {
  return call(config.baseUrl, 'credentials/list', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}
function credentialsInfo(payload, config = {}) {
  return call(config.baseUrl, 'credentials/info', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}
function credentialsAuthorize(payload, config = {}) {
  return call(config.baseUrl, 'credentials/authorize', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}
function credentialsSendOtp(payload, config = {}) {
  return call(config.baseUrl, 'credentials/sendOTP', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}
function signHash(payload, config = {}) {
  return call(config.baseUrl, 'signatures/signHash', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}
function signDoc(payload, config = {}) {
  return call(config.baseUrl, 'signatures/signDoc', { accessToken: payload.accessToken || config.accessToken, body: payload.body || payload, timeoutMs: config.timeoutMs });
}

module.exports = { info, credentialsList, credentialsInfo, credentialsAuthorize, credentialsSendOtp, signHash, signDoc };
