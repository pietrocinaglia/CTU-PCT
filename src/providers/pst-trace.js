'use strict';

const fs = require('fs');
const path = require('path');

const REDACTED = '[REDACTED]';
const PUBLIC_FIELDS = /^(?:currentFrame|actionPath|ufficioSelect|distretto|localita|tipoUfficio|codiceUfficio|fileName|mimetype|action:(?:search|searchInit|aggiorna)|d-\d+-[ops])$/i;
const SENSITIVE_NAME = /pass|pwd|secret|token|csrf|session|auth|nonce|credential|otp|pin|fiscal|^cf$|email|account|login|user/i;
const XHTML_FILES = { initial: '01-initial.xhtml', 'after-district': '02-after-district.xhtml', 'search-results': '03-search-results.xhtml' };

function decode(s) { return String(s || '').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'"); }
function escapeAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function attrs(s) {
  const out = {};
  for (const m of String(s).matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4]);
  return out;
}
function publicValue(name, value) { return PUBLIC_FIELDS.test(name) ? String(value ?? '') : REDACTED; }
function sanitizeParams(params) {
  const out = new URLSearchParams();
  for (const [name, value] of new URLSearchParams(params?.toString() || '')) out.append(name, publicValue(name, value));
  return out.toString();
}
function sanitizeUrl(value) {
  const source = decode(value);
  if (!source) return source;
  if (source.startsWith('#')) return '#';
  try {
    const u = new URL(source, 'https://servizipst.giustizia.it');
    if (!/^https?:$/.test(u.protocol)) return REDACTED;
    u.username = ''; u.password = ''; u.hash = '';
    u.pathname = u.pathname.replace(/;jsessionid=[^/;]*/gi, ';jsessionid=REDACTED');
    u.search = sanitizeParams(u.searchParams);
    return /^https?:\/\//i.test(source) ? u.toString() : `${u.pathname}${u.search}`;
  } catch { return REDACTED; }
}
function sanitizeXhtml(html) {
  let out = String(html || '');

  out = out.replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, (_m, a) => attrs(a).src ? `<script${a}></script>` : '<script>/* contenuto inline omesso nella diagnostica */</script>');
  out = out.replace(/<(?:input|button)\b[^>]*>/gi, tag => {
    const a = attrs(tag);
    if (a.value == null || (PUBLIC_FIELDS.test(a.name || '') && !SENSITIVE_NAME.test(a.name || ''))) return tag;
    return tag.replace(/\bvalue\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `value="${REDACTED}"`);
  });
  out = out.replace(/<(textarea|select)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (m, tag, a) => PUBLIC_FIELDS.test(attrs(a).name || '') ? m : `<${tag}${a}>${REDACTED}</${tag}>`);
  out = out.replace(/<meta\b[^>]*>/gi, tag => SENSITIVE_NAME.test(attrs(tag).name || '') ? tag.replace(/\bcontent\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `content="${REDACTED}"`) : tag);
  out = out.replace(/\b(href|src|action|formaction)\s*=\s*("[^"]*"|'[^']*')/gi, (_m, name, value) => `${name}="${escapeAttr(sanitizeUrl(value.slice(1, -1)))}"`);
  out = out.replace(/\b(data-[\w-]+)\s*=\s*("[^"]*"|'[^']*')/gi, (m, name) => SENSITIVE_NAME.test(name) ? `${name}="${REDACTED}"` : m);
  out = out.replace(/\s+on[\w-]+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  return out.replace(/\b(JSESSIONID|csrfToken|access_token|refresh_token|password)\s*[:=]\s*[^\s<>&"';]+/gi, `$1=${REDACTED}`);
}
function cookieNames(header) { return [...new Set(String(header || '').split(';').map(v => v.trim().split('=', 1)[0]).filter(Boolean))]; }

function createPublicTrace() {
  const exchanges = [];
  const artifacts = [];
  return {
    record({ stage, label, request, response, form, html, officeCount, error }) {
      if (!Object.hasOwn(XHTML_FILES, stage) && stage !== 'general') return;
      const record = {
        stage, label,
        request: { url: sanitizeUrl(request.url), method: request.method, payload: request.body == null ? null : sanitizeParams(request.body), cookieNames: cookieNames(request.cookie) },
        response: response ? {
          status: response.statusCode, finalUrl: sanitizeUrl(response.url || request.url),
          redirected: (response.url || request.url) !== request.url,
          contentType: String(response.headers?.['content-type'] || ''),
          bytes: response.body.length, transport: response.transport || '',
          cookieNames: cookieNames(response.cookieHeader), officeCount,
          form: form ? { action: sanitizeUrl(form.actionUrl), method: form.method, fields: sanitizeParams(form.fields), hiddenFields: sanitizeParams(form.hiddenFields), actions: Object.fromEntries(Object.entries(form.actions).map(([name, value]) => [name, publicValue(name, value)])) } : null
        } : null,

        ...(error ? { error: error.code || 'Richiesta PST non riuscita' } : {})
      };
      exchanges.push(record);
      const name = XHTML_FILES[stage];
      if (name && response && !artifacts.some(a => a.name === name)) artifacts.push({ name, text: sanitizeXhtml(html) });
    },
    finish() {
      return { exchanges, artifacts: [...artifacts, { name: '04-http-trace.json', text: JSON.stringify({ schema: 1, exchanges }, null, 2) }] };
    }
  };
}

function writeTraceArtifacts(artifacts, directory) {
  fs.mkdirSync(directory, { recursive: true });
  const files = [];
  for (const artifact of artifacts) {
    if (![...Object.values(XHTML_FILES), '04-http-trace.json'].includes(artifact.name)) throw new Error('Nome allegato diagnostico PST non valido.');
    const target = path.join(directory, artifact.name);
    fs.writeFileSync(target, artifact.text, { encoding: 'utf8', mode: 0o600 });
    files.push(artifact.name);
  }
  return files;
}

module.exports = { sanitizeParams, sanitizeUrl, sanitizeXhtml, createPublicTrace, writeTraceArtifacts };
