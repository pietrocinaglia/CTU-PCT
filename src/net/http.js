'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');

function tlsOptions(config = {}) {
  const opts = {};
  if (config.clientP12Path) {
    opts.pfx = fs.readFileSync(config.clientP12Path);
    if (config.clientP12Passphrase) opts.passphrase = config.clientP12Passphrase;
  } else if (config.clientCertPath && config.clientKeyPath) {
    opts.cert = fs.readFileSync(config.clientCertPath);
    opts.key = fs.readFileSync(config.clientKeyPath);
    if (config.clientKeyPassphrase) opts.passphrase = config.clientKeyPassphrase;
  }
  return opts;
}

function request(urlValue, { method = 'GET', headers = {}, body = null, timeoutMs = 20000, maxBytes = 96 * 1024 * 1024, tls = {}, redirects = 4 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlValue); } catch { return reject(new Error(`URL non valido: ${urlValue}`)); }
    const client = url.protocol === 'http:' ? http : https;
    const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    const req = client.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method,
      headers: {
        'User-Agent': 'CTU-PCT/0.17.1 (+desktop client)',
        'Accept': '*/*',
        ...headers,
        ...(payload ? { 'Content-Length': payload.length } : {})
      },
      ...(url.protocol === 'https:' ? tlsOptions(tls) : {})
    }, res => {
      const code = res.statusCode || 500;
      if ([301,302,303,307,308].includes(code) && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return request(next, { method: code === 303 ? 'GET' : method, headers, body: code === 303 ? null : payload, timeoutMs, maxBytes, tls, redirects: redirects - 1 }).then(resolve, reject);
      }
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxBytes) return req.destroy(new Error('Risposta remota troppo grande.'));
        chunks.push(chunk);
      });
      res.on('end', () => {
        const data = Buffer.concat(chunks);
        if (code < 200 || code >= 300) {
          return reject(new Error(`HTTP ${code}: ${data.toString('utf8', 0, Math.min(data.length, 700)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()}`));
        }
        resolve({ statusCode: code, headers: res.headers, body: data, url: url.toString(), transport: 'node:https' });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Timeout del servizio remoto.')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function isTrustChainError(error) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || error || '').toLowerCase();
  return [
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN'
  ].includes(code) ||
    msg.includes('unable to verify the first certificate') ||
    msg.includes('unable to get local issuer certificate') ||
    msg.includes('self signed certificate in certificate chain');
}

async function requestViaElectronNet(urlValue, { method = 'GET', headers = {}, body = null, timeoutMs = 20000, maxBytes = 96 * 1024 * 1024 } = {}) {
  if (!process.versions?.electron) throw new Error('Stack di rete Electron non disponibile.');
  const { net } = require('electron');
  if (!net?.fetch) throw new Error('net.fetch Electron non disponibile.');

  let url;
  try { url = new URL(urlValue); } catch { throw new Error(`URL non valido: ${urlValue}`); }
  const payload = body == null ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Timeout del servizio remoto.')), timeoutMs);
  try {
    const response = await net.fetch(url.toString(), {
      method,
      headers: {
        'User-Agent': 'CTU-PCT/0.17.1 (+desktop client; electron-net)',
        'Accept': '*/*',
        ...headers
      },
      ...(payload ? { body: payload } : {}),

      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal
    });
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxBytes) throw new Error('Risposta remota troppo grande.');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > maxBytes) throw new Error('Risposta remota troppo grande.');
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${data.toString('utf8', 0, Math.min(data.length, 700)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()}`);
    }
    return {
      statusCode: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body: data,
      url: response.url || url.toString(),
      transport: 'electron:net'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function requestWithSystemTrust(urlValue, options = {}) {
  try {
    return await request(urlValue, options);
  } catch (error) {

    const tls = options.tls || {};
    const hasClientIdentity = !!(tls.clientP12Path || tls.clientCertPath || tls.clientKeyPath);
    if (!hasClientIdentity && isTrustChainError(error) && process.versions?.electron) {
      try {
        return await requestViaElectronNet(urlValue, options);
      } catch (fallbackError) {
        const combined = new Error(`${error.message} · fallback rete macOS/Electron: ${fallbackError.message}`);
        combined.cause = fallbackError;
        throw combined;
      }
    }
    throw error;
  }
}

module.exports = { request, requestWithSystemTrust, requestViaElectronNet, isTrustChainError, tlsOptions };
