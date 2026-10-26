'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns').promises;
const { spawnSync } = require('child_process');
const { xmlEscape, tags, firstTag, stripTags, soapEnvelope, postXml } = require('../net/soap');
const { requestWithSystemTrust } = require('../net/http');
const { createPublicTrace, writeTraceArtifacts } = require('./pst-trace');

const DEFAULT_NS = 'http://www.giustizia.it/serviziTelematici/serviziGenerici';
const DEFAULT_PUBLIC_URL = 'https://servizipst.giustizia.it/PST/it/pst_2_4.wp';

function runOpenSSL(args) {
  for (const bin of ['/usr/bin/openssl', '/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', 'openssl']) {
    const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (!r.error || r.error.code !== 'ENOENT') return r;
  }
  throw new Error('OpenSSL non trovato.');
}

function normalizeText(v) { return stripTags(v).replace(/\s+/g, ' ').trim(); }
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&#160;/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m,n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m,n) => String.fromCodePoint(parseInt(n,16)));
}
function htmlText(s) { return decodeHtml(String(s || '').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim(); }
function absoluteUrl(base, href) { try { return new URL(decodeHtml(href), base).toString(); } catch { return ''; } }

function findValuesByNames(xml, names) {
  for (const n of names) {
    const v = firstTag(xml, n);
    if (v) return normalizeText(v);
  }
  return '';
}

function childBlocks(xml) {
  const re = /<(?:(?:[A-Za-z_][\w.-]*):)?([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([\s\S]*?)<\/(?:(?:[A-Za-z_][\w.-]*):)?\1\s*>/g;
  return [...String(xml || '').matchAll(re)].map(m => ({ name: m[1], body: m[2] }));
}

function collectRecordCandidates(xml, depth = 0, out = []) {
  if (depth > 9) return out;
  for (const b of childBlocks(xml)) {
    const raw = b.body;
    const code = findValuesByNames(raw, ['codiceUfficio','codiceufficio','codUfficio','idUfficio','codice']);
    const description = findValuesByNames(raw, ['descrizione','denominazione','nomeUfficio','ufficio','descrUfficio']);
    if (code && description && code !== description && /[0-9A-Z]/i.test(code)) out.push({ raw, code, description });
    collectRecordCandidates(raw, depth + 1, out);
  }
  return out;
}

function parseOffices(xml) {
  const dedup = new Map();
  for (const r of collectRecordCandidates(xml)) {
    const name = r.description;
    if (!/tribunale/i.test(name)) continue;
    const officeCode = r.code;
    const district = findValuesByNames(r.raw, ['distretto','descrizioneDistretto','descDistretto','codiceDistretto']);
    const city = findValuesByNames(r.raw, ['comune','localita','citta']);
    const kind = findValuesByNames(r.raw, ['tipoUfficio','tipoufficio','descrizioneTipoUfficio']) || 'Tribunale';
    dedup.set(officeCode, { id: officeCode, name, officeCode, district, city, kind, source: 'PST SOAP' });
  }
  return [...dedup.values()].sort((a,b) => a.name.localeCompare(b.name, 'it'));
}

function parseDistricts(xml) {
  const blocks = collectRecordCandidates(xml);
  const out = new Map();
  for (const b of blocks) {
    if (/tribunale/i.test(b.description)) continue;
    if (b.code && b.description) out.set(b.code, { code: b.code, name: b.description });
  }
  for (const ret of tags(xml, 'return')) {
    const code = findValuesByNames(ret, ['codiceDistretto','codice','id']);
    const name = findValuesByNames(ret, ['descrizione','denominazione','nome']);
    if (code && name && !/tribunale/i.test(name)) out.set(code, { code, name });
  }
  return [...out.values()];
}

function tlsConfig(config) {
  return {
    clientP12Path: config.clientP12Path || '', clientP12Passphrase: config.clientP12Passphrase || '',
    clientCertPath: config.clientCertPath || '', clientKeyPath: config.clientKeyPath || '', clientKeyPassphrase: config.clientKeyPassphrase || ''
  };
}

async function soapCall(config, operation, inner = '') {
  if (!config.endpoint) throw new Error('Proxy SOAP Catalogo PST non configurato.');
  const ns = config.namespace || DEFAULT_NS;
  const body = `<svc:${operation}>${inner}</svc:${operation}>`;
  return (await postXml(config.endpoint, soapEnvelope(ns, body), { soapAction: `${ns}/${operation}`, timeoutMs: 30000, tls: tlsConfig(config) })).body;
}

function publicSearchUrl(config = {}, params = {}) {
  const u = new URL(config.publicUrl || DEFAULT_PUBLIC_URL);
  u.searchParams.set('currentFrame', String(params.currentFrame || 8));
  u.searchParams.set('ufficioSelect', params.ufficioSelect || 'civili');
  u.searchParams.set('distretto', params.distretto || '');
  u.searchParams.set('localita', params.localita || '');
  u.searchParams.set('tipoUfficio', params.tipoUfficio || '');
  u.searchParams.set('action:search', 'ricerca');
  return u.toString();
}

function parseSelectOptions(html, selectName) {
  const source = String(html || '');
  const escaped = String(selectName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selectRe = new RegExp(`<select\\b[^>]*(?:name|id)\\s*=\\s*["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/select>`, 'i');
  const block = source.match(selectRe)?.[1] || '';
  const out = [];
  for (const m of block.matchAll(/<option\b[^>]*value\s*=\s*["\']([^"\']*)["\'][^>]*>([\s\S]*?)<\/option>/gi)) {
    const value = decodeHtml(m[1]).trim();
    const label = htmlText(m[2]);
    if (value) out.push({ value, label });
  }
  return out;
}

function parseAttributes(tag) {
  const attrs = {};
  for (const m of String(tag || '').matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[String(m[1]).toLowerCase()] = decodeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function parseFormState(html, pageUrl = DEFAULT_PUBLIC_URL) {
  const source = String(html || '');
  const forms = [...source.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
  const chosen = forms.find(m => /<(?:select|input)\b[^>]*(?:name|id)\s*=\s*["']distretto["']/i.test(m[2])) || forms[0];
  if (!chosen) return null;

  const formAttrs = parseAttributes(chosen[1]);
  const block = chosen[2];
  const fields = new URLSearchParams();
  const hiddenFields = new URLSearchParams();
  const actions = {};

  for (const m of block.matchAll(/<input\b([^>]*)>/gi)) {
    const a = parseAttributes(m[1]);
    const name = a.name || '';
    if (!name) continue;
    const type = String(a.type || 'text').toLowerCase();
    const value = a.value || '';
    if (/^(submit|button|image|reset)$/.test(type)) {

      if (name.startsWith('action:') && actions[name] == null) actions[name] = value;
      continue;
    }
    if ((type === 'checkbox' || type === 'radio') && !/\bchecked(?:\s*=|\s|$)/i.test(m[1])) continue;
    fields.append(name, value);
    if (type === 'hidden') hiddenFields.append(name, value);
  }

  for (const m of block.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const a = parseAttributes(m[1]);
    const name = a.name || a.id || '';
    if (!name) continue;
    const options = [...m[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(o => ({ attrs: parseAttributes(o[1]), rawAttrs: o[1], label: htmlText(o[2]) }));
    const selected = options.find(o => /\bselected(?:\s*=|\s|$)/i.test(o.rawAttrs)) || options[0];
    fields.set(name, selected?.attrs?.value || '');
  }

  for (const m of block.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
    const a = parseAttributes(m[1]);
    if (a.name) fields.set(a.name, htmlText(m[2]));
  }

  for (const m of block.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const a = parseAttributes(m[1]);
    if (a.name?.startsWith('action:') && actions[a.name] == null) actions[a.name] = a.value || htmlText(m[2]);
  }

  let actionUrl = pageUrl;
  try { actionUrl = new URL(formAttrs.action || pageUrl, pageUrl).toString(); } catch {}
  return {
    actionUrl,
    method: String(formAttrs.method || 'GET').toUpperCase(),
    fields,
    hiddenFields,
    actions
  };
}

function cloneFormFields(state) {
  return new URLSearchParams(state?.fields?.toString() || '');
}

function civilOfficeValue(html, state) {
  const options = parseSelectOptions(html, 'ufficioSelect');
  const civil = options.find(o => /civili/i.test(o.label) && !/penali/i.test(o.label)) || options.find(o => /^(giudiziari|civili)$/i.test(o.value));

  const selected = state?.fields?.get('ufficioSelect');
  return civil?.value || (selected && !/penali/i.test(selected) ? selected : 'civili');
}

function formSubmission(state, overrides = {}, actionName = 'action:search') {
  const params = cloneFormFields(state);
  for (const key of [...params.keys()]) if (key.startsWith('action:')) params.delete(key);
  for (const [key, value] of Object.entries(overrides || {})) params.set(key, value == null ? '' : String(value));
  const actionValue = state?.actions?.[actionName] || (actionName === 'action:aggiorna' ? 'aggiorna' : actionName === 'action:searchInit' ? 'inizia' : 'ricerca');
  params.set(actionName, actionValue);
  return params;
}

function cookieHeaderFromResponse(response) {
  const raw = response?.headers?.['set-cookie'] ?? response?.headers?.['Set-Cookie'] ?? '';
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.map(v => String(v).split(';', 1)[0]).filter(Boolean).join('; ');
}

function mergeCookieHeader(existing, incoming) {
  const jar = new Map();
  for (const source of [existing, incoming]) {
    for (const part of String(source || '').split(';')) {
      const token = part.trim();
      const at = token.indexOf('=');
      if (at > 0) jar.set(token.slice(0, at).trim(), token.slice(at + 1).trim());
    }
  }
  return [...jar.entries()].map(([k,v]) => `${k}=${v}`).join('; ');
}

function formBody(params = {}) {
  const body = new URLSearchParams();
  body.set('currentFrame', String(params.currentFrame || 8));
  body.set('ufficioSelect', params.ufficioSelect || 'civili');
  body.set('distretto', params.distretto || '');
  body.set('localita', params.localita || '');
  body.set('tipoUfficio', params.tipoUfficio || '');
  body.set('action:search', 'ricerca');
  return body.toString();
}

function safeDecodeComponent(value) {
  try { return decodeURIComponent(String(value || '').replace(/\+/g, ' ')); } catch { return decodeHtml(value); }
}

function publicDetailUrl(baseUrl, officeCode, district = '', city = '') {
  const u = new URL('/PST/it/pst_2_4.wp', baseUrl);
  u.searchParams.set('actionPath', '/ExtStr2/do/ufficiepda/uffici/ricerca/viewUfficio.action');
  u.searchParams.set('currentFrame', '8');
  u.searchParams.set('ufficioSelect', 'giudiziari');
  u.searchParams.set('codiceUfficio', officeCode);
  if (district) u.searchParams.set('distretto', district);
  if (city) u.searchParams.set('localita', city);
  return u.toString();
}

function officeNameFromContext(context, city = '') {
  const text = htmlText(context);
  const patterns = [
    /Tribunale\s+Ordinario\s*(?:di|[-–—])?\s*([A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÿ'’ .-]{1,70})/i,
    /Tribunale\s+(?:di\s+)?([A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÿ'’ .-]{1,70})/i
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const tail = String(m[1] || '').replace(/\s+(?:PEC|Telefono|Fax|Indirizzo|Dettaglio|Servizi|Distretto).*$/i, '').trim();
      if (tail) return `Tribunale di ${tail}`;
    }
  }
  return city ? `Tribunale di ${city}` : '';
}

function parsePublicOffices(html, baseUrl = DEFAULT_PUBLIC_URL) {
  const source = String(html || '');
  const dedup = new Map();
  const add = ({ officeCode, name, city = '', district = '', detailUrl = '', certificateUrl = '', pctPec = '' }) => {
    officeCode = String(officeCode || '').trim();
    name = String(name || '').replace(/\s+/g, ' ').trim();
    if (!officeCode || !/^tribunale\b/i.test(name) || dedup.has(officeCode)) return;
    dedup.set(officeCode, {
      id: officeCode, name, officeCode, district, city, kind: 'Tribunale',
      detailUrl: detailUrl || publicDetailUrl(baseUrl, officeCode, district, city),
      certificateUrl, pctPec, source: 'PST area pubblica'
    });
  };

  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const rowMatches = [...source.matchAll(rowRe)];
  const rows = rowMatches.map(m => m[1]);
  const scopes = rows.length ? rows : [source];
  let hasStructuredRecords = false;
  for (const scope of scopes) {
    const anchors = [...scope.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    for (const m of anchors) {
      const href = absoluteUrl(baseUrl, m[1]);

      if (!href || /download\.action|\.(?:cer|crt|der|pem)(?:$|\?)/i.test(href) || !/viewUfficio\.action|codiceUfficio(?:=|%3D)/i.test(href)) continue;
      let u; try { u = new URL(href); } catch { continue; }
      let officeCode = u.searchParams.get('codiceUfficio') || '';
      if (!officeCode) officeCode = safeDecodeComponent(href).match(/codiceUfficio=([^&]+)/i)?.[1] || '';
      if (!/^[0-9A-Za-z_-]{5,24}$/.test(officeCode)) continue;
      hasStructuredRecords = true;
      const cells = [...scope.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c => htmlText(c[1]));
      const city = (cells.length >= 3 ? cells[2] : '') || safeDecodeComponent(u.searchParams.get('localita') || safeDecodeComponent(href).match(/localita=([^&]+)/i)?.[1] || '').trim();
      const district = (cells.length >= 3 ? cells[1] : '') || safeDecodeComponent(u.searchParams.get('distretto') || safeDecodeComponent(href).match(/distretto=([^&]+)/i)?.[1] || '').trim();

      const pecText = cells.length >= 5 ? cells[3] : '';
      const pctPec = pecText.match(/\b[A-Z0-9._%+-]+@civile\.ptel\.giustiziacert\.it\b/i)?.[0] || '';
      const anchorText = htmlText(m[2]);
      const name = /^tribunale\b/i.test(anchorText) ? anchorText : /^(?:dettagli(?:o)?|scheda|visualizza|apri)(?:\s|$)/i.test(anchorText) ? officeNameFromContext(scope, city) : '';
      const certAnchor = anchors
        .map(x => ({ href: absoluteUrl(baseUrl, x[1]), text: htmlText(x[2]) }))
        .find(x => {
          if (!/^https?:\/\//i.test(x.href) || !/certificat|cifratur/i.test(`${x.text} ${x.href}`) || /viewUfficio\.action/i.test(x.href)) return false;
          const certificateCode = new URL(x.href).searchParams.get('codiceUfficio');
          return !certificateCode || certificateCode === officeCode;
        });
      add({ officeCode, name, city, district, detailUrl: href, certificateUrl: certAnchor?.href || '', pctPec });
    }
  }

  if (hasStructuredRecords) return [...dedup.values()].sort((a,b) => a.name.localeCompare(b.name, 'it'));
  const contextAt = (index, before, after) => {
    const row = rowMatches.find(m => index >= m.index && index < m.index + m[0].length);
    return row ? row[1] : source.slice(Math.max(0, index - before), Math.min(source.length, index + after));
  };

  const codeRe = /codiceUfficio(?:=|%3D|["']?\s*[:=]\s*["'])([0-9A-Za-z_-]{5,24})/gi;
  for (const match of source.matchAll(codeRe)) {
    const officeCode = match[1];
    const context = contextAt(match.index, 1400, 1800);
    if (!/tribunale/i.test(htmlText(context))) continue;
    const cityRaw = context.match(/localita(?:=|%3D|["']?\s*[:=]\s*["'])([^&"'<>\s]{2,100})/i)?.[1] || '';
    const districtRaw = context.match(/distretto(?:=|%3D|["']?\s*[:=]\s*["'])([^&"'<>\s]{1,40})/i)?.[1] || '';
    const city = safeDecodeComponent(cityRaw).trim();
    const district = safeDecodeComponent(districtRaw).trim();
    const hrefMatch = context.match(/(?:href\s*=\s*["'])([^"']*codiceUfficio(?:=|%3D)[^"']+)["']/i);
    const detailUrl = hrefMatch ? absoluteUrl(baseUrl, hrefMatch[1]) : publicDetailUrl(baseUrl, officeCode, district, city);
    add({ officeCode, name: officeNameFromContext(context, city), city, district, detailUrl });
  }

  const inputPatterns = [
    /<input\b[^>]*name\s*=\s*["']codiceUfficio["'][^>]*value\s*=\s*["']([^"']+)["'][^>]*>/gi,
    /<input\b[^>]*value\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']codiceUfficio["'][^>]*>/gi,
    /data-(?:codice-ufficio|codiceufficio)\s*=\s*["']([^"']+)["']/gi
  ];
  for (const re of inputPatterns) {
    for (const m of source.matchAll(re)) {
      const officeCode = decodeHtml(m[1]).trim();
      if (!/^[0-9A-Za-z_-]{5,24}$/.test(officeCode)) continue;
      const context = contextAt(m.index, 1800, 2200);
      if (!/tribunale/i.test(htmlText(context))) continue;
      const city = safeDecodeComponent(context.match(/(?:name|id)\s*=\s*["']localita["'][^>]*value\s*=\s*["']([^"']+)/i)?.[1] || '').trim();
      const district = safeDecodeComponent(context.match(/(?:name|id)\s*=\s*["']distretto["'][^>]*value\s*=\s*["']([^"']+)/i)?.[1] || '').trim();
      add({ officeCode, name: officeNameFromContext(context, city), city, district, detailUrl: publicDetailUrl(baseUrl, officeCode, district, city) });
    }
  }

  for (const m of source.matchAll(/\b(\d{10,11})\b/g)) {
    const officeCode = m[1];
    const context = contextAt(m.index, 1100, 1400);
    const text = htmlText(context);
    if (!/tribunale\s+ordinario/i.test(text)) continue;
    const name = officeNameFromContext(context, '');
    if (name) add({ officeCode, name, detailUrl: publicDetailUrl(baseUrl, officeCode) });
  }

  for (const m of source.matchAll(/<option\b[^>]*value\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi)) {
    const text = htmlText(m[2]);
    if (!/tribunale/i.test(text)) continue;
    const value = safeDecodeComponent(m[1]);
    const officeCode = value.match(/codiceUfficio=([^&]+)/i)?.[1] || value.match(/\b(\d{8,12})\b/)?.[1] || '';
    if (!officeCode) continue;
    const city = value.match(/localita=([^&]+)/i)?.[1] ? safeDecodeComponent(value.match(/localita=([^&]+)/i)[1]) : '';
    const district = value.match(/distretto=([^&]+)/i)?.[1] ? safeDecodeComponent(value.match(/distretto=([^&]+)/i)[1]) : '';
    add({ officeCode, name: text, city, district, detailUrl: publicDetailUrl(baseUrl, officeCode, district, city) });
  }

  return [...dedup.values()].sort((a,b) => a.name.localeCompare(b.name, 'it'));
}

function parseCertificateLink(html, detailUrl) {
  const source = String(html || '');
  const links = [];
  for (const m of source.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = absoluteUrl(detailUrl, m[1]);
    const text = htmlText(m[2]);
    const score = (/certificat/i.test(text) ? 8 : 0) + (/cifratur/i.test(text) ? 8 : 0) + (/\.(cer|crt|der|pem|p7b)(?:$|\?)/i.test(href) ? 7 : 0) + (/certificat|download.*cert|scarica.*cert/i.test(href) ? 5 : 0);
    if (href && score) links.push({ href, score });
  }

  for (const m of source.matchAll(/(?:https?:\/\/[^\s"'<>]+|\/?[^\s"'<>]*CertificatiCifratura\/[^\s"'<>]+\.(?:cer|crt|der|pem|p7b))/gi)) {
    const href = absoluteUrl(detailUrl, m[0]);
    if (href) links.push({ href, score: 10 });
  }
  links.sort((a,b) => b.score-a.score);
  return links[0]?.href || '';
}

async function fetchPublicOffices(config = {}, { onTrace, probeDistrict = '' } = {}) {
  const timeoutMs = Number(config.publicTimeoutMs || 20000);
  const base = config.publicUrl || DEFAULT_PUBLIC_URL;
  const attempts = [];
  let cookie = '';
  let referer = base;

  const perform = async ({ url = base, method = 'GET', body = null, label = '', stage = '' } = {}) => {
    const headers = {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'it-IT,it;q=0.9,en;q=0.5',
      Referer: referer,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body != null ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {})
    };
    const requestInfo = { url, method, body, cookie };
    let r;
    try { r = await requestWithSystemTrust(url, { method, body, timeoutMs, headers }); }
    catch (error) {
      onTrace?.({ stage, label, request: requestInfo, error });
      throw error;
    }
    cookie = mergeCookieHeader(cookie, cookieHeaderFromResponse(r));
    referer = r.url || url;
    const html = r.body.toString('utf8');
    const offices = parsePublicOffices(html, r.url || url);
    const form = parseFormState(html, r.url || url);
    onTrace?.({ stage, label, request: requestInfo, response: { ...r, cookieHeader: cookieHeaderFromResponse(r) }, form, html, officeCount: offices.length });
    if (!offices.length && label) attempts.push(`${label}: pagina senza elenco riconoscibile`);
    return { html, offices, response: r, form };
  };

  const submit = async (state, overrides, actionName, label = '', stage = '') => {
    if (!state) throw new Error('Form PST di ricerca non individuato.');
    const params = formSubmission(state, overrides, actionName);
    let method = state.method || 'POST';
    if (!/^(GET|POST)$/i.test(method)) method = 'POST';
    let url = state.actionUrl || base;
    let body = null;
    if (method === 'GET') {
      const u = new URL(url);

      for (const key of [...u.searchParams.keys()]) {
        if (key.startsWith('action:') || params.has(key) || /^(ufficioSelect|distretto|localita|tipoUfficio)$/.test(key)) u.searchParams.delete(key);
      }
      for (const [k,v] of params) u.searchParams.append(k, v);
      url = u.toString();
    } else {
      body = params.toString();
    }
    return perform({ url, method, body, label, stage });
  };

  let landing;
  try {
    landing = await perform({ url: base, method: 'GET', label: 'servizipst.giustizia.it GET iniziale', stage: 'initial' });
  } catch (e) {
    attempts.push(`servizipst.giustizia.it GET iniziale: ${e.message}`);
  }

  if (landing?.offices?.length) return landing.offices;

  let state = landing?.form || null;
  let firstHtml = landing?.html || '';

  if (!state) {
    for (const method of ['GET', 'POST']) {
      try {
        const url = method === 'GET' ? publicSearchUrl({ ...config, publicUrl: base }, { ufficioSelect: 'civili' }) : base;
        const body = method === 'POST' ? formBody({ ufficioSelect: 'civili' }) : null;
        const result = await perform({ url, method, body, label: `servizipst.giustizia.it ${method}` });
        firstHtml ||= result.html;
        state ||= result.form;
        if (result.offices.length) return result.offices;
      } catch (e) {
        attempts.push(`servizipst.giustizia.it ${method}: ${e.message}`);
      }
    }
  }

  if (!state && firstHtml) state = parseFormState(firstHtml, base);
  if (!state) {
    const detail = attempts.slice(-6).join(' · ');
    throw new Error(`Area pubblica PST raggiungibile, ma il form di ricerca uffici non è interpretabile.${detail ? ` (${detail})` : ''}`);
  }
  const civilValue = civilOfficeValue(firstHtml, state);

  if (probeDistrict) {
    const districts = parseSelectOptions(landing?.html || firstHtml, 'distretto');
    const target = districts.find(d => d.value === probeDistrict || d.label.toUpperCase() === probeDistrict.toUpperCase()) || districts[0];
    if (target) {
      try {
        const overrides = { ufficioSelect: civilValue, distretto: target.value, localita: '', tipoUfficio: '' };
        const updated = await submit(state, overrides, 'action:aggiorna', `distretto ${target.label} aggiorna`, 'after-district');
        state = updated.form || state;
        const tribunalType = parseSelectOptions(updated.html, 'tipoUfficio').find(t => /tribunale/i.test(t.label));
        const searched = await submit(state, { ...overrides, tipoUfficio: tribunalType?.value || '' }, 'action:search', `distretto ${target.label} ricerca`, 'search-results');
        state = searched.form || state;
      } catch (e) { attempts.push(`diagnostica distretto ${target.label}: ${e.message}`); }
    }
  }

  try {
    const general = await submit(state, { ufficioSelect: civilValue, distretto: '', localita: '', tipoUfficio: '' }, 'action:search', 'ricerca generale', 'general');
    state = general.form || state;
    if (general.offices.length) return general.offices;
    firstHtml ||= general.html;
  } catch (e) {
    attempts.push(`ricerca generale: ${e.message}`);
  }

  const districtSource = landing?.html || firstHtml;
  const districtOptions = parseSelectOptions(districtSource, 'distretto')
    .filter(x => x.value && !/^(-1|0|tutti|all)$/i.test(x.value));
  const all = new Map();

  for (const d of districtOptions) {
    try {
      const updated = await submit(state, {
        ufficioSelect: civilValue,
        distretto: d.value,
        localita: '',
        tipoUfficio: ''
      }, 'action:aggiorna', `distretto ${d.label || d.value} aggiorna`);
      state = updated.form || state;

      const typeOptions = parseSelectOptions(updated.html, 'tipoUfficio');
      const tribunalType = typeOptions.find(x => /tribunale\s+ordinario/i.test(x.label)) || typeOptions.find(x => /^tribunale\b/i.test(x.label));

      const searched = await submit(state, {
        ufficioSelect: civilValue,
        distretto: d.value,
        localita: '',
        tipoUfficio: tribunalType?.value || ''
      }, 'action:search', `distretto ${d.label || d.value} ricerca`);
      state = searched.form || state;

      for (const office of searched.offices) {
        if (!office.district) office.district = d.label || d.value;
        all.set(office.officeCode, office);
      }
    } catch (e) {
      attempts.push(`distretto ${d.label || d.value}: ${e.message}`);
    }
  }

  if (all.size) return [...all.values()].sort((a,b) => a.name.localeCompare(b.name, 'it'));

  const typeOptions = parseSelectOptions(firstHtml, 'tipoUfficio');
  const tribunalType = typeOptions.find(x => /tribunale\s+ordinario/i.test(x.label)) || typeOptions.find(x => /^tribunale\b/i.test(x.label));
  if (tribunalType?.value) {
    try {
      const result = await submit(state, { ufficioSelect: civilValue, distretto: '', localita: '', tipoUfficio: tribunalType.value }, 'action:search', 'tipo Tribunale');
      if (result.offices.length) return result.offices;
    } catch (e) {
      attempts.push(`tipo Tribunale: ${e.message}`);
    }
  }

  const detail = attempts.slice(-8).join(' · ');
  throw new Error(`Area pubblica PST raggiungibile, ma il portale non ha restituito un elenco di Tribunali interpretabile.${detail ? ` (${detail})` : ''}`);
}

async function fetchSoapOffices(config) {
  const districtsXml = await soapCall(config, 'getDistretti', '');
  const districts = parseDistricts(districtsXml);
  if (!districts.length) {
    const allXml = await soapCall(config, 'getListaUfficiGiudiziari', '<svc:distretto></svc:distretto><svc:comune></svc:comune><svc:tipoufficio></svc:tipoufficio>');
    const offices = parseOffices(allXml);
    if (!offices.length) throw new Error('Il Catalogo PST SOAP ha risposto, ma l’elenco uffici non è interpretabile.');
    return offices;
  }
  const all = new Map();
  for (const d of districts) {
    const xml = await soapCall(config, 'getListaUfficiGiudiziariDistretto', `<svc:distretto>${xmlEscape(d.code)}</svc:distretto><svc:filtraSoppressi>true</svc:filtraSoppressi>`);
    for (const office of parseOffices(xml)) { if (!office.district) office.district = d.name; all.set(office.officeCode, office); }
  }
  const offices = [...all.values()].sort((a,b) => a.name.localeCompare(b.name, 'it'));
  if (!offices.length) throw new Error('Nessun Tribunale restituito dal Catalogo PST SOAP.');
  return offices;
}

function cachePath(baseDir) { return path.join(baseDir, 'pst-catalog', 'offices.json'); }
function alphabeticalOffices(items) {
  return [...items].sort((a, b) => String(a.name || '').trim().localeCompare(String(b.name || '').trim(), 'it', { sensitivity: 'base', numeric: true })
    || String(a.officeCode || a.id || '').localeCompare(String(b.officeCode || b.id || ''), 'it', { numeric: true }));
}
function readAnyCache(baseDir) {
  const p = cachePath(baseDir); if (!fs.existsSync(p)) return null;
  try { const data = JSON.parse(fs.readFileSync(p, 'utf8')); return Array.isArray(data.items) ? data : null; } catch { return null; }
}
function readFreshCache(baseDir, maxHours) {
  const data = readAnyCache(baseDir); if (!data) return null;
  const age = Date.now() - new Date(data.checkedAt || data.updatedAt).getTime(); return data.items.length && age <= maxHours * 3600000 ? data : null;
}
function writeCache(baseDir, items, source) {
  const p = cachePath(baseDir); fs.mkdirSync(path.dirname(p), { recursive: true });
  const previous = readAnyCache(baseDir), now = new Date().toISOString();
  const unchanged = previous && JSON.stringify(previous.items) === JSON.stringify(items);
  const pending = p + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(pending, JSON.stringify({ updatedAt: unchanged ? previous.updatedAt : now, checkedAt: now,
    source, items: unchanged ? previous.items : items }, null, 2));
  fs.renameSync(pending, p);
  return readAnyCache(baseDir);
}
function cachedOffices(baseDir, query = '') {
  const cache = readAnyCache(baseDir);
  const q = String(query).trim().toLocaleLowerCase('it');
  const items = (cache?.items || []).filter(o => !q || `${o.name} ${o.city || ''} ${o.district || ''}`.toLocaleLowerCase('it').includes(q));
  return { loaded: !!cache?.items.length, source: cache ? 'PST cache locale' : 'PST non disponibile',
    updatedAt: cache?.updatedAt, checkedAt: cache?.checkedAt, total: cache?.items.length || 0,
    contentSha256: crypto.createHash('sha256').update(JSON.stringify(cache?.items || [])).digest('hex'), items: alphabeticalOffices(items).slice(0, 160) };
}

function pageTitle(html) {
  const m = String(html || '').match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return m ? htmlText(m[1]) : '';
}

function formNames(html) {
  const out = new Set();
  for (const m of String(html || '').matchAll(/<(?:input|select|textarea|button)\b[^>]*(?:name|id)\s*=\s*["']([^"']+)["']/gi)) out.add(decodeHtml(m[1]).trim());
  return [...out].filter(Boolean).sort();
}

async function diagnose(config = {}, baseDir = '') {
  const started = Date.now();
  const base = config.publicUrl || DEFAULT_PUBLIC_URL;
  let host = '';
  try { host = new URL(base).hostname; } catch { host = 'servizipst.giustizia.it'; }
  const checks = [];
  const details = {
    target: base,
    host,
    finalUrl: '',
    transport: '',
    contentType: '',
    bytes: 0,
    title: '',
    formFields: [],
    districts: [],
    officeTypes: [],
    officeSample: [],
    certificate: null,
    soap: null
  };
  const push = (id, label, ok, detail, status = ok ? 'ok' : 'error') => {
    checks.push({ id, label, ok: !!ok, status, detail: String(detail || '') });
  };

  try {
    const addresses = await dns.lookup(host, { all: true });
    const printable = addresses.map(a => `${a.address}${a.family ? ` (IPv${a.family})` : ''}`).join(', ');
    push('dns', 'DNS', addresses.length > 0, printable || 'Nessun indirizzo restituito');
  } catch (e) {
    push('dns', 'DNS', false, e.message || String(e));
  }

  const trace = createPublicTrace();
  let sawLanding = false;
  const onTrace = event => {
    trace.record(event);
    if (event.stage !== 'initial') return;
    sawLanding = true;
    if (!event.response) {
      push('https', 'HTTPS / TLS', false, event.error?.message || 'Connessione non riuscita.');
      push('page', 'Pagina pubblica PST', false, 'Non analizzata perché la connessione HTTPS non è riuscita.', 'skipped');
      push('form', 'Struttura ricerca uffici', false, 'Non analizzata.', 'skipped');
      return;
    }
    const r = event.response;
    const landingHtml = event.html;
    details.finalUrl = r.url || base;
    details.transport = r.transport || '';
    details.contentType = String(r.headers?.['content-type'] || r.headers?.['Content-Type'] || '');
    details.bytes = r.body.length;
    details.title = pageTitle(landingHtml);
    details.formFields = formNames(landingHtml);
    details.districts = parseSelectOptions(landingHtml, 'distretto');
    details.officeTypes = parseSelectOptions(landingHtml, 'tipoUfficio');
    push('https', 'HTTPS / TLS', true, `HTTP ${r.statusCode} · ${details.transport || 'HTTPS'} · ${details.bytes} byte · ${details.finalUrl}`);
    const hasUsefulForm = details.formFields.some(x => /distretto|tipoUfficio|ufficioSelect|localita/i.test(x));
    push('page', 'Pagina pubblica PST', !!landingHtml, `${details.title || 'Titolo non rilevato'} · ${details.formFields.length} campi form rilevati`);
    push('form', 'Struttura ricerca uffici', hasUsefulForm || details.districts.length > 0 || details.officeTypes.length > 0,
      `${details.districts.length} distretti · ${details.officeTypes.length} tipi ufficio · campi: ${details.formFields.slice(0, 18).join(', ') || 'nessuno'}`);
  };

  let offices = [];
  try {
    offices = await fetchPublicOffices(config, { onTrace, probeDistrict: 'TORINO' });
    details.officeSample = offices.slice(0, 8).map(o => ({ name: o.name, officeCode: o.officeCode, district: o.district || '', city: o.city || '' }));
    push('catalog', 'Elenco Tribunali', offices.length > 0, `${offices.length} Tribunali riconosciuti${details.officeSample.length ? ` · esempio: ${details.officeSample.map(o => o.name).join(', ')}` : ''}`);
  } catch (e) {
    push('catalog', 'Elenco Tribunali', false, e.message || String(e));
  }
  if (!sawLanding) push('https', 'HTTPS / TLS', false, 'Nessuna risposta iniziale acquisita.');

  const captured = trace.finish();
  details.exchanges = captured.exchanges;
  details.captureDirectory = '';
  details.captureFiles = captured.artifacts.map(a => a.name);
  if (baseDir) {
    try {
      const directory = path.join(baseDir, 'pst-catalog', 'diagnostics', `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`);
      writeTraceArtifacts(captured.artifacts, directory);
      details.captureDirectory = directory;
    } catch (e) { push('capture', 'Salvataggio diagnostica', false, e.message); }
  }

  if (offices.length && baseDir) {
    try {
      const office = offices[0];
      const resolved = await resolveOffice(office, baseDir, { ...config, endpoint: '' });
      details.certificate = {
        office: office.name,
        officeCode: office.officeCode,
        format: resolved.certificateFormat || '',
        sha256: resolved.certificateSha256 || '',
        source: resolved.source || ''
      };
      push('certificate', 'Certificato di cifratura', !!resolved.certificatePath,
        `${office.name} · ${resolved.certificateFormat || 'X.509'} · SHA-256 ${(resolved.certificateSha256 || '').slice(0, 16)}…`);
    } catch (e) {
      push('certificate', 'Certificato di cifratura', false, e.message || String(e));
    }
  } else {
    push('certificate', 'Certificato di cifratura', false, offices.length ? 'Directory diagnostica non disponibile.' : 'Test non eseguito: nessun Tribunale disponibile.', 'skipped');
  }

  if (config.endpoint) {
    try {
      const xml = await soapCall(config, 'getDistretti', '');
      const districts = parseDistricts(xml);
      details.soap = { endpoint: config.endpoint, districts: districts.length };
      push('soap', 'SOAP / mTLS', true, `${districts.length} distretti restituiti da ${config.endpoint}`);
    } catch (e) {
      details.soap = { endpoint: config.endpoint, error: e.message || String(e) };
      push('soap', 'SOAP / mTLS', false, e.message || String(e));
    }
  } else {
    push('soap', 'SOAP / mTLS', false, 'Fallback SOAP non configurato.', 'skipped');
  }

  const ok = checks.filter(c => c.status !== 'skipped').every(c => c.ok);
  const generatedAt = new Date().toISOString();
  const reportLines = [
    'CTU PCT - Diagnostica Catalogo PST',
    `Generato: ${generatedAt}`,
    `Target: ${base}`,
    '',
    ...checks.map(c => `${c.status === 'skipped' ? '—' : c.ok ? '✓' : '✕'} ${c.label}: ${c.detail}`),
    '',
    'Dettagli tecnici:',
    `Host: ${host}`,
    `URL finale: ${details.finalUrl || '—'}`,
    `Trasporto: ${details.transport || '—'}`,
    `Content-Type: ${details.contentType || '—'}`,
    `Byte risposta: ${details.bytes || 0}`,
    `Titolo pagina: ${details.title || '—'}`,
    `Campi form: ${details.formFields.join(', ') || '—'}`,
    `Distretti rilevati: ${details.districts.length}`,
    `Tipi ufficio rilevati: ${details.officeTypes.length}`,
    `Tribunali riconosciuti: ${offices.length}`,
    `Acquisizione XHTML: ${details.captureDirectory || 'allegata al risultato diagnostico'}`,
    `File acquisiti: ${details.captureFiles.join(', ')}`,
    '',
    'Opzioni distretto (value → label):',
    ...details.districts.map(d => `${d.value} → ${d.label}`),
    '',
    'Scambi HTTP sanitizzati:',
    JSON.stringify(details.exchanges, null, 2),
    `Durata: ${Date.now() - started} ms`
  ];
  return { ok, generatedAt, durationMs: Date.now() - started, checks, details, artifacts: captured.artifacts, reportText: reportLines.join('\n') };
}

async function health(config = {}) {
  const publicEnabled = config.publicEnabled !== false;
  if (publicEnabled) {
    try { const offices = await fetchPublicOffices(config); return { ok: true, configured: true, channel: 'public', offices: offices.length, message: 'Area pubblica PST raggiungibile' }; }
    catch (publicError) {
      if (!config.endpoint) return { ok: false, configured: true, channel: 'public', message: publicError.message };
    }
  }
  try {
    const xml = await soapCall(config, 'getDistretti', '');
    return { ok: true, configured: true, channel: 'soap', districts: parseDistricts(xml).length, message: 'Proxy SOAP PST raggiungibile' };
  } catch (e) { return { ok: false, configured: !!config.endpoint || publicEnabled, message: e.message }; }
}

async function listOffices(query, baseDir, config = {}, { force = false, cacheOnly = false } = {}) {
  if (cacheOnly && !force) return cachedOffices(baseDir, query);
  const maxHours = Number(config.cacheHours || 24);
  let cache = force ? null : readFreshCache(baseDir, maxHours);
  let source = cache?.source || 'PST cache';
  let warnings = [];
  if (!cache) {
    let items = null;
    if (config.publicEnabled !== false) {
      try { items = await fetchPublicOffices(config); source = 'PST area pubblica'; }
      catch (e) { warnings.push(`Area pubblica: ${e.message}`); }
    }
    if (!items && config.endpoint) {
      try { items = await fetchSoapOffices(config); source = 'PST SOAP/mTLS'; }
      catch (e) { warnings.push(`SOAP: ${e.message}`); }
    }
    if (!items) {
      const stale = readAnyCache(baseDir);
      if (!stale) throw new Error(warnings.join(' · ') || 'Catalogo PST non disponibile.');
      cache = stale; source = `${stale.source || 'PST'} · cache offline`; warnings.push('Uso dell’ultima cache disponibile.');
    } else {
      cache = writeCache(baseDir, items, source);
    }
  }
  const q = String(query || '').trim().toLocaleLowerCase('it');
  const items = q ? cache.items.filter(o => `${o.name} ${o.city || ''} ${o.district || ''}`.toLocaleLowerCase('it').includes(q)) : cache.items;
  return { mode: 'auto', source, updatedAt: cache.updatedAt, warnings, items: alphabeticalOffices(items).slice(0, 160) };
}

function findBase64Certificate(xml) {
  for (const key of ['return','certificato','certificate','binaryoutput','content']) {
    for (const raw of tags(xml, key)) {
      const v = stripTags(raw).replace(/\s+/g, '');
      if (v.length > 300 && /^[A-Za-z0-9+/=]+$/.test(v)) return v;
    }
  }
  const candidates = String(xml).match(/[A-Za-z0-9+/=]{500,}/g) || [];
  return candidates.sort((a,b) => b.length-a.length)[0] || '';
}

function validateAndDescribeCertificate(certPath) {
  let r = runOpenSSL(['x509','-inform','DER','-in',certPath,'-noout','-subject','-issuer','-serial','-dates']);
  let format = 'DER';
  if (r.status !== 0) { r = runOpenSSL(['x509','-in',certPath,'-noout','-subject','-issuer','-serial','-dates']); format = 'PEM'; }
  if (r.status !== 0) throw new Error('Il certificato restituito dal PST non è un X.509 leggibile.');
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(certPath)).digest('hex');
  return { format, sha256, openssl: String(r.stdout || '').trim() };
}

function certPath(baseDir, officeCode) {
  const dir = path.join(baseDir, 'pst-catalog', 'certificates'); fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${String(officeCode).replace(/[^A-Za-z0-9_-]/g,'_')}.cer`);
}
function cachedCertificate(baseDir, officeCode) {
  const p = certPath(baseDir, officeCode); if (!fs.existsSync(p)) return null;
  try { return { path: p, ...validateAndDescribeCertificate(p) }; } catch { return null; }
}

async function downloadPublicCertificate(office, config, baseDir) {
  let url = office.certificateUrl || '';
  if (!url && office.detailUrl) {
    const detail = await requestWithSystemTrust(office.detailUrl, { timeoutMs: Number(config.publicTimeoutMs || 20000), headers: { Accept: 'text/html,application/xhtml+xml' } });
    url = parseCertificateLink(detail.body.toString('utf8'), detail.url || office.detailUrl);
  }
  if (!url) throw new Error('Link pubblico del certificato non individuato per questo ufficio.');
  const r = await requestWithSystemTrust(url, { timeoutMs: Number(config.publicTimeoutMs || 20000), headers: { Accept: 'application/pkix-cert,application/x-x509-ca-cert,application/octet-stream,*/*' }, maxBytes: 4 * 1024 * 1024 });
  let data = r.body;
  const text = data.toString('utf8').trim();
  if (/^-----BEGIN CERTIFICATE-----/.test(text)) data = Buffer.from(text, 'utf8');
  else if (/^[A-Za-z0-9+/=\r\n\s]{500,}$/.test(text) && !text.includes('<')) {
    try { const decoded = Buffer.from(text.replace(/\s+/g,''), 'base64'); if (decoded.length > 200) data = decoded; } catch {}
  }
  const out = certPath(baseDir, office.officeCode); fs.writeFileSync(out, data);
  return { out, ...validateAndDescribeCertificate(out), certificateUrl: url };
}

async function downloadSoapCertificate(office, config, baseDir) {
  const xml = await soapCall(config, 'getCertificato', `<svc:codiceUfficio>${xmlEscape(office.officeCode)}</svc:codiceUfficio>`);
  const b64 = findBase64Certificate(xml); if (!b64) throw new Error('Il PST SOAP non ha restituito un certificato interpretabile.');
  const out = certPath(baseDir, office.officeCode); fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  return { out, ...validateAndDescribeCertificate(out) };
}

async function resolveOffice(office, baseDir, config = {}) {
  if (!office?.officeCode) throw new Error('Codice ufficio non disponibile.');
  const warnings = [];
  if (config.publicEnabled !== false && (office.detailUrl || office.certificateUrl)) {
    try {
      const cert = await downloadPublicCertificate(office, config, baseDir);
      return { ...office, certificatePath: cert.out, certificateSha256: cert.sha256, certificateFormat: cert.format, certificateInfo: cert.openssl, certificateUrl: cert.certificateUrl, source: 'PST area pubblica', warnings };
    } catch (e) { warnings.push(`Area pubblica: ${e.message}`); }
  }
  if (config.endpoint) {
    try {
      const cert = await downloadSoapCertificate(office, config, baseDir);
      return { ...office, certificatePath: cert.out, certificateSha256: cert.sha256, certificateFormat: cert.format, certificateInfo: cert.openssl, source: 'PST SOAP/mTLS', warnings };
    } catch (e) { warnings.push(`SOAP: ${e.message}`); }
  }
  const cached = cachedCertificate(baseDir, office.officeCode);
  if (cached) return { ...office, certificatePath: cached.path, certificateSha256: cached.sha256, certificateFormat: cached.format, certificateInfo: cached.openssl, source: 'PST cache certificato', warnings: [...warnings, 'Usata copia locale del certificato.'] };
  throw new Error(warnings.join(' · ') || 'Certificato dell’ufficio non disponibile.');
}

module.exports = {
  listOffices, cachedOffices, resolveOffice, health, diagnose,
  fetchPublicOffices, fetchSoapOffices, parsePublicOffices, parseCertificateLink,
  parseOffices, parseDistricts, findBase64Certificate, publicSearchUrl, parseSelectOptions
};
