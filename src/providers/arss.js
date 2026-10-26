'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { xmlEscape, tags, firstTag, stripTags, soapEnvelope, postXml } = require('../net/soap');

const DEFAULTS = {
  namespace: 'http://arubasignservice.arubapec.it/',
  certID: 'AS0',
  typeHSM: 'cosign',
  transport: 'BYNARYNET'
};

function merged(config = {}) { return { ...DEFAULTS, ...config }; }

async function health(config = {}) {
  const c = merged(config);
  if (!c.endpoint) return { ok: false, configured: false, message: 'Endpoint ARSS non configurato.' };
  const xml = soapEnvelope(c.namespace, '<svc:getVersion/>');
  try {
    const r = await postXml(c.endpoint, xml, { soapAction: `${c.namespace}getVersion`, timeoutMs: 12000 });
    return { ok: true, configured: true, version: stripTags(firstTag(r.body, 'return')) || 'ARSS raggiungibile' };
  } catch (e) {
    return { ok: false, configured: true, message: e.message };
  }
}

function authXml(credentials, config) {
  const c = merged(config);
  const typeOtpAuth = String(credentials.typeOtpAuth || c.typeOtpAuth || '').trim();
  if (!typeOtpAuth) throw new Error('Dominio Aruba typeOtpAuth non configurato.');
  return `<svc:identity>` +
    `<svc:otpPwd>${xmlEscape(credentials.otp)}</svc:otpPwd>` +
    `<svc:typeHSM>${xmlEscape(c.typeHSM)}</svc:typeHSM>` +
    `<svc:typeOtpAuth>${xmlEscape(typeOtpAuth)}</svc:typeOtpAuth>` +
    `<svc:user>${xmlEscape(credentials.username)}</svc:user>` +
    `<svc:userPWD>${xmlEscape(credentials.password)}</svc:userPWD>` +
    `</svc:identity>`;
}

function requestXmlForFile(filePath, config) {
  const c = merged(config);
  const data = fs.readFileSync(filePath).toString('base64');
  const srcName = path.basename(filePath);
  return `<svc:SignRequestV2>` +
    `<svc:binaryinput>${data}</svc:binaryinput>` +
    `<svc:certID>${xmlEscape(c.certID)}</svc:certID>` +
    `<svc:dstName>${xmlEscape(srcName.endsWith('.p7m') ? srcName : `${srcName}.p7m`)}</svc:dstName>` +
    `<svc:requiredmark>false</svc:requiredmark>` +
    `<svc:srcName>${xmlEscape(srcName)}</svc:srcName>` +
    `<svc:transport>${xmlEscape(c.transport)}</svc:transport>` +
    `</svc:SignRequestV2>`;
}

function extractSignResults(xml) {
  const blocks = tags(xml, 'return_signs');
  return blocks.map(block => ({
    status: stripTags(firstTag(block, 'status')),
    returnCode: stripTags(firstTag(block, 'return_code')),
    description: stripTags(firstTag(block, 'description')),
    binaryoutput: stripTags(firstTag(block, 'binaryoutput')),
    stream: stripTags(firstTag(block, 'stream'))
  }));
}

async function signBatch({ files, outputDir, username, password, otp, typeOtpAuth }, config = {}) {
  const c = merged(config);
  if (!c.endpoint) throw new Error('Endpoint Aruba ARSS non configurato. Apri Impostazioni.');
  if (!username || !password || !otp) throw new Error('Username, password e OTP Aruba sono obbligatori.');
  if (!Array.isArray(files) || !files.length) return [];
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`File da firmare non trovato: ${f}`);
  fs.mkdirSync(outputDir, { recursive: true });

  const identity = authXml({ username, password, otp, typeOtpAuth }, c);
  const requests = files.map(f => requestXmlForFile(f, c)).join('');

  const operation = `<svc:pkcs7signV2_multiple>${identity}${requests}<svc:detached>false</svc:detached></svc:pkcs7signV2_multiple>`;
  const xml = soapEnvelope(c.namespace, operation);
  const response = await postXml(c.endpoint, xml, {
    soapAction: `${c.namespace}pkcs7signV2_multiple`,
    timeoutMs: Math.max(45000, files.length * 15000)
  });

  const outerStatus = stripTags(firstTag(firstTag(response.body, 'return'), 'status'));
  const outerCode = stripTags(firstTag(firstTag(response.body, 'return'), 'return_code'));
  const outerDescription = stripTags(firstTag(firstTag(response.body, 'return'), 'description'));
  const results = extractSignResults(response.body);
  if (!results.length) {
    throw new Error(`ARSS non ha restituito documenti firmati${outerDescription ? `: ${outerDescription}` : ''}${outerCode ? ` [${outerCode}]` : ''}.`);
  }
  if (results.length !== files.length) {
    throw new Error(`ARSS ha restituito ${results.length} firme per ${files.length} documenti.`);
  }

  const output = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const ok = !result.status || /^OK$/i.test(result.status);
    if (!ok || !result.binaryoutput) {
      throw new Error(`ARSS: ${result.description || outerDescription || 'firma non completata'}${result.returnCode ? ` [${result.returnCode}]` : ''}`);
    }
    const buffer = Buffer.from(result.binaryoutput.replace(/\s+/g, ''), 'base64');
    if (!buffer.length) throw new Error(`ARSS ha restituito una firma vuota per ${path.basename(files[i])}.`);
    const name = path.basename(files[i]).toLowerCase().endsWith('.p7m') ? path.basename(files[i]) : `${path.basename(files[i])}.p7m`;
    const out = path.join(outputDir, name);
    fs.writeFileSync(out, buffer);
    output.push({ inputPath: files[i], outputPath: out, status: result.status || outerStatus || 'OK', returnCode: result.returnCode || outerCode || '' });
  }
  return output;
}

function createSession(baseDir) {
  const dir = path.join(baseDir, 'arss-sessions', `${Date.now()}-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { health, signBatch, createSession, extractSignResults };
