'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');

function xmlEscape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function decodeXml(value) {
  return String(value ?? '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

function localNamePattern(name) {
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `(?:[A-Za-z_][\\w.-]*:)?${escaped}`;
}

function tags(xml, name) {
  const p = localNamePattern(name);
  const re = new RegExp(`<${p}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${p}\\s*>`, 'gi');
  return [...String(xml || '').matchAll(re)].map(m => decodeXml(m[1].trim()));
}

function firstTag(xml, name) {
  return tags(xml, name)[0] ?? '';
}

function stripTags(value) {
  return decodeXml(String(value ?? '').replace(/<[^>]*>/g, '').trim());
}

function soapEnvelope(namespace, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:svc="${xmlEscape(namespace)}">` +
    `<soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;
}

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

function postXml(endpoint, xml, { soapAction = '', timeoutMs = 30000, tls = {} } = {}) {
  return new Promise((resolve, reject) => {
    if (!endpoint) return reject(new Error('Endpoint SOAP non configurato.'));
    let url;
    try { url = new URL(endpoint); } catch { return reject(new Error('Endpoint SOAP non valido.')); }
    const client = url.protocol === 'http:' ? http : https;
    const data = Buffer.from(xml, 'utf8');
    const req = client.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'Content-Length': data.length,
        ...(soapAction ? { SOAPAction: `"${soapAction}"` } : {})
      },
      ...(url.protocol === 'https:' ? tlsOptions(tls) : {})
    }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 96 * 1024 * 1024) {
          req.destroy(new Error('Risposta SOAP troppo grande.'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode || 500) < 200 || (res.statusCode || 500) >= 300) {
          return reject(new Error(`HTTP ${res.statusCode}: ${stripTags(firstTag(body, 'faultstring') || body).slice(0, 700)}`));
        }
        const fault = firstTag(body, 'Fault');
        if (fault) return reject(new Error(`SOAP Fault: ${stripTags(firstTag(fault, 'faultstring') || fault).slice(0, 700)}`));
        resolve({ statusCode: res.statusCode, headers: res.headers, body });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Timeout del servizio remoto.')));
    req.on('error', reject);
    req.end(data);
  });
}

module.exports = { xmlEscape, decodeXml, tags, firstTag, stripTags, soapEnvelope, postXml };
