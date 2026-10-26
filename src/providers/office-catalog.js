'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DEMO_OFFICES = [
  'Tribunale di Ancona','Tribunale di Bari','Tribunale di Bologna','Tribunale di Brescia',
  'Tribunale di Cagliari','Tribunale di Catania','Tribunale di Firenze','Tribunale di Genova',
  'Tribunale di Milano','Tribunale di Napoli','Tribunale di Palermo','Tribunale di Perugia',
  'Tribunale di Roma','Tribunale di Salerno','Tribunale di Torino','Tribunale di Trento',
  'Tribunale di Trieste','Tribunale di Venezia','Tribunale di Verona'
].map((name, i) => ({
  id: `DEMO-${String(i + 1).padStart(3, '0')}`,
  name,
  officeCode: `DEMO${String(i + 1).padStart(6, '0')}`,
  district: name.replace('Tribunale di ', ''),
  kind: 'Tribunale',
  demo: true
}));

function runOpenSSL(args) {
  const bins = ['/usr/bin/openssl', '/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', 'openssl'];
  for (const bin of bins) {
    const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (!r.error || r.error.code !== 'ENOENT') return r;
  }
  throw new Error('OpenSSL non trovato.');
}

function safeId(value) { return String(value).replace(/[^a-z0-9_-]/gi, '_'); }

function ensureDemoRecipientCertificate(office, baseDir) {
  const dir = path.join(baseDir || path.join(os.tmpdir(), 'ctu-pct-demo'), 'office-certificates');
  fs.mkdirSync(dir, { recursive: true });
  const id = safeId(office.officeCode);
  const key = path.join(dir, `${id}.key.pem`);
  const cert = path.join(dir, `${id}.cert.pem`);
  if (!fs.existsSync(cert) || !fs.existsSync(key)) {
    const cn = `${office.name} - CERTIFICATO DEMO`;
    const r = runOpenSSL([
      'req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','3650',
      '-keyout',key,'-out',cert,
      '-subj',`/C=IT/O=CTU PCT Prototype/OU=Ufficio demo/CN=${cn}`
    ]);
    if (r.status !== 0) throw new Error(`Impossibile creare certificato demo ufficio: ${r.stderr || ''}`);
  }
  return cert;
}

function listOffices(query = '') {
  const q = String(query || '').trim().toLocaleLowerCase('it');
  const items = q ? DEMO_OFFICES.filter(o => o.name.toLocaleLowerCase('it').includes(q)) : DEMO_OFFICES;
  return { mode: 'demo', source: 'Catalogo PST simulato', items };
}

function resolveOffice(id, baseDir) {
  const office = DEMO_OFFICES.find(o => o.id === id || o.officeCode === id);
  if (!office) throw new Error('Ufficio non trovato nel catalogo demo.');
  const certificatePath = ensureDemoRecipientCertificate(office, baseDir);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(certificatePath)).digest('hex');
  return { ...office, certificatePath, certificateSha256: sha256, source: 'demo' };
}

module.exports = { listOffices, resolveOffice, DEMO_OFFICES };
