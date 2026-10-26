'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function runOpenSSL(args) {
  const bins = ['/usr/bin/openssl', '/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', 'openssl'];
  for (const bin of bins) {
    const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (!r.error || r.error.code !== 'ENOENT') return r;
  }
  throw new Error('OpenSSL non trovato.');
}

function ensureSigner(baseDir) {
  const dir = path.join(baseDir || path.join(os.tmpdir(), 'ctu-pct-demo'), 'mock-arss');
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, 'mock-arss.key.pem');
  const cert = path.join(dir, 'mock-arss.cert.pem');
  if (!fs.existsSync(key) || !fs.existsSync(cert)) {
    const r = runOpenSSL([
      'req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','3650',
      '-keyout',key,'-out',cert,
      '-subj','/C=IT/O=CTU PCT Prototype/OU=ARSS Simulation/CN=CTU Firma Remota Simulata/serialNumber=TINIT-DEMO000000'
    ]);
    if (r.status !== 0) throw new Error(`Creazione identità firma demo fallita: ${r.stderr || ''}`);
  }
  return { key, cert };
}

function signCades(inputPath, outputDir, baseDir) {
  if (!fs.existsSync(inputPath)) throw new Error(`File da firmare non trovato: ${inputPath}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const signer = ensureSigner(baseDir);
  let name = path.basename(inputPath);
  if (!name.toLowerCase().endsWith('.p7m')) name += '.p7m';
  const out = path.join(outputDir, name);
  const r = runOpenSSL([
    'cms','-sign','-binary','-nodetach','-md','sha256',
    '-in',inputPath,'-signer',signer.cert,'-inkey',signer.key,
    '-outform','DER','-out',out
  ]);
  if (r.status !== 0) throw new Error(`Firma CAdES simulata fallita: ${r.stderr || ''}`);
  return out;
}

function createSession(baseDir) {
  const root = baseDir || path.join(os.tmpdir(), 'ctu-pct-demo');
  const dir = path.join(root, 'sessions', `${Date.now()}-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function authenticate({ username, password }) {
  await new Promise(r => setTimeout(r, 450));
  if (!username || !password) return { ok: false, message: 'Inserisci username e password.' };
  return { ok: true, sessionId: crypto.randomUUID(), displayName: username };
}

async function authorizeOtp({ otp }) {
  await new Promise(r => setTimeout(r, 500));
  if (!/^\d{6,8}$/.test(String(otp || '').trim())) return { ok: false, message: 'OTP non valido nel simulatore.' };
  return { ok: true };
}

module.exports = { signCades, createSession, authenticate, authorizeOtp, ensureSigner };
