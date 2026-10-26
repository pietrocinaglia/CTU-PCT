'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { inspectCmsForPct, removeUnsignedRevocations } = require('./cms-pct');
const { normalizeFiscalIdentifier, evaluateDocuments } = require('./signer-consistency');
const { requireValidXml } = require('./xml-schema');

const ALLOWED_BASE_EXTENSIONS = new Set([
  '.pdf', '.rtf', '.jpg', '.jpeg', '.tif', '.tiff', '.gif', '.dcm',
  '.mp4', '.m4v', '.mov', '.mpg', '.mpeg', '.avi', '.mp3', '.flac',
  '.raw', '.wav', '.aiff', '.aif', '.txt', '.xml', '.html', '.htm',
  '.eml', '.msg', '.zip', '.rar', '.arj'
]);

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function normalizeRole(role) {
  const allowed = new Set(['Speciale', 'Contenzioso', 'Agraria', 'Lavoro', 'VolontariaGiurisdizione']);
  if (!allowed.has(role)) throw new Error(`Ruolo non supportato nel prototipo: ${role}`);
  return role;
}

function assertCaseData(data) {
  if (!data.officeCode || !String(data.officeCode).trim()) throw new Error('Codice ufficio obbligatorio.');
  if (!/^\d+(?:\/\d+)?$/.test(String(data.rg).trim())) throw new Error('Numero RG non valido.');
  if (!/^20\d{2}$/.test(String(data.year).trim())) throw new Error('Anno non valido.');
  normalizeRole(data.role);
  if (data.grade && !['Primo', 'Secondo'].includes(data.grade)) throw new Error('Grado non valido.');
  if (data.references && (!Array.isArray(data.references) || data.references.some(r => typeof r !== 'string'))) throw new Error('Riferimenti non validi.');
  if (data.urgent !== undefined && typeof data.urgent !== 'boolean') throw new Error('Urgenza non valida.');
}

const DEPOSIT_EVENTS = Object.freeze({
  depositoPerizia: 'Deposito perizia', istanzaGenericaCTU: 'Istanza generica CTU',
  istanzaLiquidazioneCTU: 'Istanza liquidazione CTU', integrazionePerizia: 'Integrazione perizia',
  richiestaProrogaTerminiPerizia: 'Richiesta proroga termini perizia', AttoNonCodificato: 'Atto non codificato',
  DepositoGiuramentoTelematico: 'Deposito giuramento telematico'
});

function generateDatiAttoXml(data, profile) {
  assertCaseData(data);
  const p = profile;
  const event = data.depositEvent || p.depositEvent;
  if (!Object.hasOwn(DEPOSIT_EVENTS, event)) throw new Error('Tipo di deposito CTU non supportato.');
  const references = (data.references || []).map(r => r.trim()).filter(Boolean);
  const [rg, sub] = String(data.rg).trim().split('/');
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
`<${p.rootElement}\n` +
`  xmlns="${esc(p.professionalNamespace)}"\n` +
`  xmlns:evt="${esc(p.eventsNamespace)}"\n` +
`  xmlns:pt="${esc(p.actsNamespace)}"${data.urgent ? ' urgente="true"' : ''}>\n` +
`  <pt:procedimento ufficio="${esc(data.officeCode.trim())}" ruolo="${esc(normalizeRole(data.role))}">\n` +
`    <pt:numero${sub ? ` sub="${esc(sub)}"` : ''}>${esc(rg)}</pt:numero>\n` +
`    <pt:anno>${esc(String(data.year).trim())}</pt:anno>\n` +
`  </pt:procedimento>\n` +
references.map(r => `  <pt:riferimento>${esc(r)}</pt:riferimento>\n`).join('') +
`  <deposito>\n` +
`    <evt:${event}/>\n` +
`  </deposito>\n` +
`</${p.rootElement}>\n`;
}

function generateIndiceBustaXml(mainFile, attachments, datiAttoSignedName = 'DatiAtto.xml.p7m') {
  if (!mainFile) throw new Error('Atto principale mancante.');
  const attoName = path.basename(mainFile);
  const names = new Set(['IndiceBusta.xml', attoName]);
  for (const name of [datiAttoSignedName, ...attachments.map(f => path.basename(f))]) {
    if (names.has(name)) {
      throw new Error(`Nome duplicato nella busta: ${name}. Rimuovi il file ripetuto oppure assegna nomi distinti ai file.`);
    }
    names.add(name);
  }
  if (attoName === 'IndiceBusta.xml') throw new Error('Il nome IndiceBusta.xml è riservato all’indice della busta.');
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE IndiceBusta SYSTEM "IndiceBusta.dtd">\n<IndiceBusta>\n`;
  xml += `  <Atto Nome="${esc(attoName)}" ID="ATTO_PRINCIPALE"/>\n`;
  xml += `  <Allegato Nome="${esc(datiAttoSignedName)}" ID="DATI_ATTO" Tipo="DA"/>\n`;
  attachments.forEach((f, i) => {
    xml += `  <Allegato Nome="${esc(path.basename(f))}" ID="ALLEGATO_${i + 1}" Tipo="SM"/>\n`;
  });
  xml += `</IndiceBusta>\n`;
  return xml;
}

function effectiveOriginalExtension(filePath) {
  let name = path.basename(filePath).toLowerCase();
  if (name.endsWith('.p7m')) name = name.slice(0, -4);
  return path.extname(name);
}

function validateAttachmentName(filePath) {
  const ext = effectiveOriginalExtension(filePath);
  if (!ALLOWED_BASE_EXTENSIONS.has(ext)) {
    return { ok: false, message: `Formato non ammesso nel profilo prototipo: ${path.basename(filePath)}` };
  }
  return { ok: true };
}

function runOpenSSL(args, options = {}) {
  const candidates = ['/usr/bin/openssl', '/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', 'openssl'];
  let last;
  for (const bin of candidates) {
    const r = spawnSync(bin, args, { encoding: options.binary ? null : 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (!r.error || r.error.code !== 'ENOENT') return { ...r, bin };
    last = r;
  }
  return last || { status: 127, stderr: 'OpenSSL non trovato' };
}

function parseDistinguishedName(value = '') {
  const cleaned = String(value).replace(/^subject=|^issuer=/i, '').trim();
  const cnMatch = cleaned.match(/(?:^|[,\/])\s*CN\s*=\s*([^,\/]+)/i);
  const fiscalMatch = cleaned.match(/(?:^|[,\/])\s*(?:serialNumber|SERIALNUMBER|2\.5\.4\.5)\s*=\s*([^,\/]+)/i);
  const fiscalCode = fiscalMatch ? normalizeFiscalIdentifier(fiscalMatch[1]) : '';
  return { raw: cleaned, cn: cnMatch ? cnMatch[1].trim() : '', fiscalCode };
}

function normalizeSerial(value = '') {
  return String(value).replace(/^0x/i, '').replace(/[^0-9a-f]/gi, '').replace(/^0+/, '').toUpperCase() || '0';
}

function certificateDetailsFromPem(pem, tmpDir, index = 0) {
  const certPath = path.join(tmpDir, `cert-${index}.pem`);
  fs.writeFileSync(certPath, pem, 'utf8');
  const r = runOpenSSL(['x509', '-in', certPath, '-noout', '-subject', '-issuer', '-serial', '-dates', '-fingerprint', '-sha256', '-nameopt', 'RFC2253,utf8']);
  if (r.status !== 0) return null;
  const lines = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
  const pick = prefix => (lines.find(x => x.toLowerCase().startsWith(prefix.toLowerCase())) || '').slice(prefix.length).trim();
  const subject = parseDistinguishedName(pick('subject='));
  const issuer = parseDistinguishedName(pick('issuer='));
  const fingerprintLine = lines.find(x => /fingerprint=/i.test(x)) || '';
  return {
    subject: subject.raw,
    subjectCN: subject.cn,
    fiscalCode: subject.fiscalCode,
    issuer: issuer.raw,
    issuerCN: issuer.cn,
    serial: pick('serial='),
    notBefore: pick('notBefore='),
    notAfter: pick('notAfter='),
    fingerprint: fingerprintLine.split('=').slice(1).join('=').trim()
  };
}

function extractAllCertificateDetails(filePath, signersOnly = false) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-certs-'));
  const certsPath = path.join(tmpDir, 'certs.pem');
  try {

    const r = runOpenSSL(['cms', '-verify', '-inform', 'DER', '-in', filePath, '-noverify', '-binary',
      '-out', path.join(tmpDir, 'content.bin'), signersOnly ? '-signer' : '-certsout', certsPath]);
    if (r.status !== 0 || !fs.existsSync(certsPath)) return [];
    const text = fs.readFileSync(certsPath, 'utf8');
    const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
    return blocks.map((pem, i) => certificateDetailsFromPem(pem, tmpDir, i)).filter(Boolean);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function extractSignerInfos(filePath) {
  const r = runOpenSSL(['cms', '-cmsout', '-print', '-inform', 'DER', '-in', filePath]);
  if (r.status !== 0) return [];
  const text = String(r.stdout || '');
  const start = text.indexOf('signerInfos:');
  if (start < 0) return [];
  const signerText = text.slice(start);
  const positions = [];
  const re = /d\.issuerAndSerialNumber:\s*\n\s*issuer:\s*([^\n]+)\n\s*serialNumber:\s*([^\s\n]+)/g;
  let m;
  while ((m = re.exec(signerText))) {
    const raw = m[2].trim();

    const serial = /^\d+$/.test(raw) ? BigInt(raw).toString(16).toUpperCase() : normalizeSerial(raw);
    positions.push({ index: m.index, issuer: m[1].trim(), serial });
  }
  return positions.map((item, i) => {
    const segment = signerText.slice(item.index, positions[i + 1]?.index ?? signerText.length);
    const signingTime = segment.match(/object:\s*signingTime[\s\S]*?(?:UTCTIME|GENERALIZEDTIME):([^\n]+)/i)?.[1]?.trim() || '';
    const digestAlgorithm = segment.match(/digestAlgorithm:[\s\S]*?algorithm:\s*([^\s(]+)/i)?.[1]?.trim() || '';
    const signatureAlgorithm = segment.match(/signatureAlgorithm:[\s\S]*?algorithm:\s*([^\s(]+)/i)?.[1]?.trim() || '';
    return { issuer: item.issuer, serial: item.serial, signingTime, digestAlgorithm, signatureAlgorithm };
  });
}

function extractVerifiedSignerDetails(filePath) {
  const certificates = extractAllCertificateDetails(filePath, true);
  const signerInfos = extractSignerInfos(filePath);
  return certificates.map(cert => {
    const sameSerial = certificates.filter(other => normalizeSerial(other.serial) === normalizeSerial(cert.serial));
    const info = sameSerial.length === 1
      ? signerInfos.find(signer => normalizeSerial(signer.serial) === normalizeSerial(cert.serial)) || {} : {};
    return { ...info, ...cert, integrity: true };
  });
}

function extractCadesContent(filePath, outPath) {
  const attempts = [
    ['cms', '-verify', '-inform', 'DER', '-in', filePath, '-noverify', '-binary', '-out', outPath],
    ['smime', '-verify', '-inform', 'DER', '-in', filePath, '-noverify', '-binary', '-out', outPath]
  ];
  const errors = [];
  for (const args of attempts) {
    const r = runOpenSSL(args);
    if (r && r.status === 0) return { ok: true, openssl: r.bin };
    errors.push((r && r.stderr) || 'Errore OpenSSL');
  }
  try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
  return { ok: false, message: 'Firma CAdES non verificabile dal prototipo.', errorDetails: errors.join('\n') };
}

function detectContentType(filePath, buffer) {
  const n = path.basename(filePath).toLowerCase();
  if (buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) || n.endsWith('.pdf')) return { kind: 'pdf', mime: 'application/pdf' };
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) || n.endsWith('.png')) return { kind: 'image', mime: 'image/png' };
  if ((buffer[0] === 0xff && buffer[1] === 0xd8) || /\.(jpe?g)$/i.test(n)) return { kind: 'image', mime: 'image/jpeg' };
  if (/\.(gif)$/i.test(n)) return { kind: 'image', mime: 'image/gif' };
  if (/\.(tif|tiff)$/i.test(n)) return { kind: 'image', mime: 'image/tiff' };
  if (/\.(xml)$/i.test(n)) return { kind: 'text', mime: 'application/xml' };
  if (/\.(txt|html?|csv)$/i.test(n)) return { kind: 'text', mime: 'text/plain' };
  return { kind: 'binary', mime: 'application/octet-stream' };
}

function inspectCadesDetailed(filePath, outputDir) {
  if (!fs.existsSync(filePath)) return { ok: false, message: 'File non trovato.' };
  const dir = outputDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-reader-'));
  fs.mkdirSync(dir, { recursive: true });
  const originalName = path.basename(filePath).replace(/\.p7m$/i, '') || 'contenuto.bin';
  const safeName = originalName.replace(/[\\/:*?"<>|]/g, '_');
  const extractedPath = path.join(dir, `${Date.now()}-${safeName}`);
  const verified = extractCadesContent(filePath, extractedPath);
  if (!verified.ok) return verified;
  const content = fs.readFileSync(extractedPath);
  const certificates = extractAllCertificateDetails(filePath);
  const signatures = extractVerifiedSignerDetails(filePath);
  const contentType = detectContentType(originalName, content);
  return {
    ok: true,
    filePath,
    fileName: path.basename(filePath),
    originalName,
    extractedPath,
    extractedSize: content.length,
    contentSha256: crypto.createHash('sha256').update(content).digest('hex'),
    contentType,
    details: signatures[0] || {},
    signatures,
    certificateCount: certificates.length,
    signatureCount: signatures.length,
    openssl: verified.openssl,
    pctCompatibility: inspectPctCompatibility(filePath)
  };
}

function inspectCades(filePath, { requirePdf = false } = {}) {
  if (!fs.existsSync(filePath)) return { ok: false, message: 'File non trovato.' };
  const tmp = path.join(os.tmpdir(), `ctu-pct-${crypto.randomUUID()}.bin`);
  const result = extractCadesContent(filePath, tmp);
  if (!result.ok) return result;
  let content = Buffer.alloc(0);
  try { content = fs.readFileSync(tmp); } finally { try { fs.unlinkSync(tmp); } catch {} }
  if (requirePdf && !content.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    return { ok: false, message: 'Il contenuto firmato non risulta un PDF.' };
  }
  const signatures = extractVerifiedSignerDetails(filePath);
  return { ok: true, extractedSize: content.length, details: signatures[0] || {}, signatures,
    pctCompatibility: inspectPctCompatibility(filePath) };
}

function inspectPctCompatibility(filePath) {
  try {
    const cms = inspectCmsForPct(fs.readFileSync(filePath));
    return { checked: true, revocationFree: cms.revocationFree, cms,
      message: cms.revocationFree ? 'Nessun dato di revoca incorporato rilevato.' : `${cms.revocationCount} dati o attributi di revoca incorporati.` };
  } catch (e) {
    return { checked: false, revocationFree: false, message: e.message };
  }
}

function prepareCadesForPct(filePath, { requirePdf = false, outputPath, extractSigners = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-signature-'));
  try {
    const originalContent = path.join(dir, 'original.bin');
    const verified = extractCadesContent(filePath, originalContent);
    if (!verified.ok) throw new Error(verified.message);
    const original = fs.readFileSync(originalContent);
    if (requirePdf && !original.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Il contenuto firmato non risulta un PDF.');
    const source = fs.readFileSync(filePath);
    const converted = removeUnsignedRevocations(source);
    const candidate = path.join(dir, 'candidate.p7m');
    fs.writeFileSync(candidate, converted.buffer, { mode: 0o600 });
    const convertedContent = path.join(dir, 'converted.bin');
    if (!extractCadesContent(candidate, convertedContent).ok) throw new Error('La firma della copia preparata per PCT non supera la verifica crittografica.');
    if (!original.equals(fs.readFileSync(convertedContent))) throw new Error('La copia PCT non conserva il contenuto originale.');
    const hash = b => crypto.createHash('sha256').update(b).digest('hex');
    const audit = {
      fileName: path.basename(filePath), changed: converted.changed,
      sourceSha256: hash(source), preparedSha256: hash(converted.buffer), contentSha256: hash(original),
      before: converted.before, after: converted.after,
      checks: { originalSignatureIntegrity: true, preparedSignatureIntegrity: true, identicalContent: true,
        identicalSignerInfos: true, identicalCertificates: true, noEmbeddedRevocationData: true },
      trustChainValidated: false
    };
    if (outputPath) {
      if (path.resolve(outputPath) === path.resolve(filePath)) throw new Error('La copia PCT deve avere un percorso distinto dall’originale.');
      if (fs.existsSync(outputPath)) throw new Error('Il file di destinazione esiste già. Scegli un nome nuovo per la copia.');
      fs.mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(outputPath, converted.buffer, { flag: 'wx', mode: 0o600 });
    }
    return { buffer: converted.buffer, content: original, audit, outputPath: outputPath || '',
      signers: extractSigners ? extractVerifiedSignerDetails(candidate) : [] };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function wrapBase64(buf) {
  const s = buf.toString('base64');
  return s.match(/.{1,76}/g)?.join('\r\n') || '';
}

function mimeTypeFor(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.xml')) return 'application/xml';
  if (n.endsWith('.p7m')) return 'application/pkcs7-mime';
  if (n.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

function buildMimeAttoMsg(parts) {
  const boundary = `----CTUPCT-${crypto.randomBytes(18).toString('hex')}`;
  const chunks = [];
  chunks.push(Buffer.from(`MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`, 'utf8'));
  for (const part of parts) {
    const data = part.buffer ?? fs.readFileSync(part.path);
    const name = part.name ?? path.basename(part.path);
    const header = `--${boundary}\r\nContent-Type: ${part.contentType || mimeTypeFor(name)}; name="${name.replaceAll('"', '')}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${name.replaceAll('"', '')}"\r\n\r\n`;
    chunks.push(Buffer.from(header, 'utf8'));
    chunks.push(Buffer.from(wrapBase64(data) + '\r\n', 'ascii'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'ascii'));
  return Buffer.concat(chunks);
}

function normalizeCertificate(certPath, tmpDir) {
  const pem = path.join(tmpDir, 'recipient.pem');
  let r = runOpenSSL(['x509', '-in', certPath, '-out', pem]);
  if (r.status === 0) return pem;
  r = runOpenSSL(['x509', '-inform', 'DER', '-in', certPath, '-out', pem]);
  if (r.status !== 0) throw new Error(`Certificato ufficio non leggibile: ${(r.stderr || '').trim()}`);
  return pem;
}

function encryptAttoMsgAes256(attoMsgPath, certPath, outPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-cert-'));
  try {
    const pem = normalizeCertificate(certPath, tmpDir);
    let r = runOpenSSL(['cms', '-encrypt', '-binary', '-aes256', '-outform', 'DER', '-in', attoMsgPath, '-out', outPath, pem]);
    if (r.status !== 0) {
      r = runOpenSSL(['smime', '-encrypt', '-binary', '-aes256', '-outform', 'DER', '-in', attoMsgPath, '-out', outPath, pem]);
    }
    if (r.status !== 0) throw new Error(`Cifratura AES-256 fallita: ${(r.stderr || '').trim()}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function inspectEnvelope(encPath, maxBytes = 60 * 1024 * 1024) {
  const stat = fs.statSync(encPath);
  const checks = [];
  checks.push({ id: 'size', ok: stat.size <= maxBytes, label: `Dimensione ${(stat.size / 1024 / 1024).toFixed(2)} MB / ${(maxBytes / 1024 / 1024).toFixed(0)} MB` });
  const r = runOpenSSL(['asn1parse', '-inform', 'DER', '-in', encPath, '-i']);
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  checks.push({ id: 'der', ok: r.status === 0, label: 'Struttura DER/PKCS#7 leggibile' });
  checks.push({ id: 'aes256', ok: /aes-256|aes256|2\.16\.840\.1\.101\.3\.4\.1\.(2|22|42)/i.test(text), label: 'Algoritmo AES-256 rilevato' });
  return {
    ok: checks.every(c => c.ok),
    checks,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(encPath)).digest('hex'),
    size: stat.size
  };
}

function writeEnvelope({ outDir, caseData, profile, mainFile, attachments, datiAttoSigned, recipientCertificate, schemaPath, schemaRoot }) {
  assertCaseData(caseData);
  if (!mainFile || !datiAttoSigned || !recipientCertificate) throw new Error('File obbligatori mancanti.');
  const indexXml = generateIndiceBustaXml(mainFile, attachments, path.basename(datiAttoSigned));

  const signatures = [];
  const prepare = (filePath, requirePdf = false, extractSigners = false) => {
    try {
      const result = prepareCadesForPct(filePath, { requirePdf, extractSigners });
      signatures.push(result.audit);
      return { name: path.basename(filePath), buffer: result.buffer, content: result.content, signers: result.signers };
    } catch (e) { throw new Error(`${path.basename(filePath)}: ${e.message}`); }
  };
  const mainPart = prepare(mainFile, true, true);
  const datiPart = prepare(datiAttoSigned, false, true);
  const signerConsistency = { ...evaluateDocuments(caseData.professionalFiscalCode, [
    { label: 'Atto principale', signatures: mainPart.signers },
    { label: 'DatiAtto.xml', signatures: datiPart.signers }
  ]), trustChainValidated: false };
  if (signerConsistency.status === 'mismatch') {
    const different = signerConsistency.documents.filter(document => document.status === 'mismatch').map(document => document.label);
    throw new Error(`Coerenza firmatario: ${different.join(' e ')} non risultano firmati dal C.F. del profilo selezionato. Seleziona il profilo corretto o firma nuovamente i documenti.`);
  }
  const xmlValidation = requireValidXml(datiPart.content, { schemaPath, schemaRoot });
  const expectedXml = Buffer.from(generateDatiAttoXml(caseData, profile), 'utf8');
  if (!expectedXml.equals(datiPart.content)) throw new Error('DatiAtto.xml firmato non coincide con i dati del procedimento correnti. Rigenera l’XML e firmalo nuovamente.');
  const attachmentParts = [];
  for (const f of attachments) {
    const v = validateAttachmentName(f);
    if (!v.ok) throw new Error(v.message);
    if (f.toLowerCase().endsWith('.p7m')) {
      attachmentParts.push(prepare(f));
    } else attachmentParts.push({ name: path.basename(f), buffer: fs.readFileSync(f) });
  }
  for (const part of attachmentParts) {
    const content = part.content || part.buffer;
    if (content.equals(mainPart.content) || content.equals(mainPart.buffer)) throw new Error('Non puoi riallegare l’atto principale, anche con un nome diverso.');
  }
  if (['Atto.enc', 'Atto.msg', 'IndiceBusta.xml', 'validation-report.json', 'Atto - contenuto', 'README.txt'].some(name => fs.existsSync(path.join(outDir, name)))) {
    throw new Error('La cartella contiene già una busta. Scegli una nuova cartella per conservare i file esistenti.');
  }
  fs.mkdirSync(outDir, { recursive: true });
  const indexPath = path.join(outDir, 'IndiceBusta.xml');
  fs.writeFileSync(indexPath, indexXml, 'utf8');
  const parts = [
    { name: 'IndiceBusta.xml', buffer: Buffer.from(indexXml, 'utf8'), contentType: 'application/xml' },
    datiPart, mainPart, ...attachmentParts
  ];
  const attoMsg = buildMimeAttoMsg(parts);
  const msgPath = path.join(outDir, 'Atto.msg');
  fs.writeFileSync(msgPath, attoMsg);
  const encPath = path.join(outDir, 'Atto.enc');
  encryptAttoMsgAes256(msgPath, recipientCertificate, encPath);
  const report = inspectEnvelope(encPath, profile.maxEnvelopeBytes);
  const contentsPath = path.join(outDir, 'Atto - contenuto');
  fs.mkdirSync(contentsPath, { mode: 0o700 });
  const backupFiles = parts.map(part => {
    fs.writeFileSync(path.join(contentsPath, part.name), part.buffer, { mode: 0o600, flag: 'wx' });
    return { name: part.name, bytes: part.buffer.length, sha256: crypto.createHash('sha256').update(part.buffer).digest('hex') };
  });
  const readmePath = path.join(outDir, 'README.txt');
  fs.writeFileSync(readmePath, 'La cartella «Atto - contenuto» contiene le copie esatte dei file inclusi in Atto.enc, compreso IndiceBusta.xml.\n\nConservare questa cartella esclusivamente come backup personale. Per il deposito tramite PEC utilizzare Atto.enc.\nLe copie dei file firmati possono essere state preparate senza informazioni di revoca incorporate; i file originali selezionati non sono stati modificati.\n', { mode: 0o600, flag: 'wx' });
  const reportPath = path.join(outDir, 'validation-report.json');
  fs.writeFileSync(reportPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    prototype: true,
    profile: profile.id,
    caseData,
    files: {
      main: path.basename(mainFile),
      datiAtto: path.basename(datiAttoSigned),
      attachments: attachments.map(f => path.basename(f)),
      recipientCertificate: path.basename(recipientCertificate)
    },
    signatures,
    signerConsistency,
    xmlValidation,
    backup: { folder: 'Atto - contenuto', readme: 'README.txt', files: backupFiles },
    envelope: report
  }, null, 2));
  return { encPath, msgPath, indexPath, reportPath, contentsPath, readmePath, report, signatures, signerConsistency, xmlValidation };
}

module.exports = {
  DEPOSIT_EVENTS,
  ALLOWED_BASE_EXTENSIONS,
  generateDatiAttoXml,
  generateIndiceBustaXml,
  validateAttachmentName,
  inspectCades,
  inspectCadesDetailed,
  inspectPctCompatibility,
  prepareCadesForPct,
  buildMimeAttoMsg,
  inspectEnvelope,
  encryptAttoMsgAes256,
  writeEnvelope,
  esc
};
