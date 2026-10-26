'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const pct = require('./pct');

const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

function openssl(args) {
  const result = spawnSync('/usr/bin/openssl', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`Collaudo locale: ${result.error?.message || result.stderr?.trim() || 'OpenSSL non riuscito.'}`);
  }
}

function xmlValue(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    const predefined = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (predefined[entity]) return predefined[entity];
    const number = entity.startsWith('#x') ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : match;
  });
}

function readMimeParts(message) {
  const raw = message.toString('latin1');
  const headerEnd = raw.indexOf('\r\n\r\n');
  const headers = raw.slice(0, headerEnd);
  const boundary = headers.match(/Content-Type:\s*multipart\/mixed\s*;\s*boundary="([^"\r\n]+)"/i)?.[1];
  if (headerEnd < 0 || !boundary) throw new Error('Seleziona Atto.msg generato dall’app: il contenitore MIME non è riconoscibile.');
  const segments = raw.slice(headerEnd + 4).split(`--${boundary}`).slice(1);
  if (!segments.length || !segments.at(-1).startsWith('--')) throw new Error('Il contenitore MIME è incompleto.');
  const parts = [];
  for (const segment of segments.slice(0, -1)) {
    const body = segment.replace(/^\r\n/, '');
    const end = body.indexOf('\r\n\r\n');
    if (end < 0) throw new Error('Una parte MIME non contiene le intestazioni previste.');
    const partHeaders = Buffer.from(body.slice(0, end), 'latin1').toString('utf8').replace(/\r\n[ \t]+/g, ' ');
    const filename = partHeaders.match(/Content-Disposition:[^\r\n]*\bfilename="([^"\r\n]+)"/i)?.[1];
    if (!filename || !/Content-Transfer-Encoding:\s*base64\s*(?:\r\n|$)/i.test(partHeaders)) {
      throw new Error('Una parte MIME non ha nome o codifica base64 riconoscibili.');
    }
    const encoded = body.slice(end + 4).replace(/\s/g, '');
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new Error(`Contenuto base64 non valido: ${filename}`);
    }
    parts.push({ filename, buffer: Buffer.from(encoded, 'base64') });
  }
  return parts;
}

function runLocalEnvelopeTest({ msgPath, outDir }) {
  const original = fs.readFileSync(msgPath);
  const inputParts = readMimeParts(original);
  fs.mkdirSync(outDir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(outDir, 'COLLAUDO-LOCALE-'));
  fs.chmodSync(folder, 0o700);
  const paths = {
    folder,
    certificate: path.join(folder, 'destinatario-test.cert.pem'),
    privateKey: path.join(folder, 'destinatario-test.key.pem'),
    original: path.join(folder, 'Atto-originale.msg'),
    encrypted: path.join(folder, 'Atto-test.enc'),
    decrypted: path.join(folder, 'Atto-decifrato.msg'),
    contents: path.join(folder, 'contenuti'),
    report: path.join(folder, 'verifica-locale.json')
  };
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30',
    '-keyout', paths.privateKey, '-out', paths.certificate,
    '-subj', '/C=IT/O=CTU PCT Collaudo Locale/CN=DESTINATARIO DI TEST - NON DEPOSITARE']);
  fs.chmodSync(paths.privateKey, 0o600);
  fs.writeFileSync(paths.original, original, { mode: 0o600 });
  pct.encryptAttoMsgAes256(paths.original, paths.certificate, paths.encrypted);
  openssl(['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', paths.encrypted,
    '-recip', paths.certificate, '-inkey', paths.privateKey, '-out', paths.decrypted]);
  const decrypted = fs.readFileSync(paths.decrypted);
  const parts = readMimeParts(decrypted);
  fs.mkdirSync(paths.contents, { mode: 0o700 });
  const files = parts.map((part, index) => {
    const safeName = part.filename.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120);
    const outputPath = path.join(paths.contents, `${String(index).padStart(2, '0')}_${safeName}`);
    fs.writeFileSync(outputPath, part.buffer, { mode: 0o600 });
    return { filename: part.filename, bytes: part.buffer.length, sha256: sha256(part.buffer), outputPath,
      matchesInputPart: part.filename === inputParts[index]?.filename && part.buffer.equals(inputParts[index]?.buffer || Buffer.alloc(0)) };
  });
  const counts = new Map();
  for (const file of files) counts.set(file.filename, (counts.get(file.filename) || 0) + 1);
  const indexes = parts.filter(p => p.filename === 'IndiceBusta.xml');
  const references = indexes.length === 1 ? [...indexes[0].buffer.toString('utf8').matchAll(/<(?:Atto|Allegato)\b[^>]*\bNome=(['"])(.*?)\1/g)].map(m => xmlValue(m[2])) : [];
  const checks = [
    { id: 'roundtrip', ok: original.equals(decrypted), label: 'Atto.msg decifrato identico byte per byte all’originale' },
    { id: 'parts', ok: parts.length === inputParts.length && files.every(p => p.matchesInputPart), label: 'Contenuti di tutte le parti MIME invariati' },
    { id: 'unique-names', ok: [...counts.values()].every(n => n === 1), label: 'Nomi dei file univoci nella busta' },
    { id: 'index', ok: indexes.length === 1 && references.length >= 2 && new Set(references).size === references.length && references.every(name => counts.get(name) === 1) && references.length + 1 === files.length, label: 'Referenze Nome nell’indice corrispondenti alle parti MIME' }
  ];
  const envelope = pct.inspectEnvelope(paths.encrypted);
  const result = {
    ok: envelope.ok && checks.every(c => c.ok), testOnly: true, productionValidated: false,
    generatedAt: new Date().toISOString(), source: path.resolve(msgPath), paths,
    originalSha256: sha256(original), decryptedSha256: sha256(decrypted),
    checks, files, envelope,
    limitations: 'Controllo locale di cifratura, contenuti MIME e referenze dei nomi. Non valida DTD/XSD, firme qualificate o accettazione PST. Atto-test.enc è cifrato per il destinatario di test e non va depositato.'
  };
  fs.writeFileSync(paths.report, JSON.stringify(result, null, 2), { mode: 0o600 });
  return result;
}

module.exports = { runLocalEnvelopeTest };
