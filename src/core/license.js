'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class LicenseStore {
  constructor({ licensePath, italianPath, noticePath, metadataPath, acceptancePath, appVersion }) {
    Object.assign(this, { licensePath, italianPath, noticePath, metadataPath, acceptancePath, appVersion });
  }

  document() {
    const englishText = fs.readFileSync(this.licensePath, 'utf8');
    const text = fs.readFileSync(this.italianPath, 'utf8');
    const notice = fs.readFileSync(this.noticePath, 'utf8');
    const metadata = JSON.parse(fs.readFileSync(this.metadataPath, 'utf8'));
    if (![englishText, text, notice].every(value => value.trim()) || !metadata.version || !metadata.author || !metadata.originalSource) {
      throw new Error('Testo o informazioni della licenza non disponibili. L’applicazione resta bloccata.');
    }
    const documentHash = crypto.createHash('sha256').update(JSON.stringify({ metadata, text, englishText, notice })).digest('hex');
    return { metadata, text, englishText, notice, documentHash };
  }

  state() {
    const document = this.document();
    let record;
    try { record = JSON.parse(fs.readFileSync(this.acceptancePath, 'utf8')); } catch { record = null; }
    const confirmed = !!(record && (record.acceptedTerms === true
      || (record.acceptedTerms === undefined && record.acceptedLicense === true && record.acknowledgedAsIs === true)));
    const accepted = !!(confirmed
      && record.documentHash === document.documentHash && record.licenseVersion === document.metadata.version
      && typeof record.acceptedAt === 'string' && Number.isFinite(Date.parse(record.acceptedAt)));
    return { ...document, accepted, acceptedAt: accepted ? record.acceptedAt : null };
  }

  requireAccepted() {
    if (!this.state().accepted) throw new Error('Prima di utilizzare CTU PCT devi accettare la licenza e le avvertenze d’uso, compreso l’articolo 5.');
  }

  accept(payload = {}) {
    const document = this.document();
    if (payload.documentHash !== document.documentHash || payload.licenseVersion !== document.metadata.version) {
      throw new Error('I termini sono cambiati. Rileggi la licenza e accettala nuovamente.');
    }
    if (payload.acceptedTerms !== true) throw new Error('È necessaria la conferma di accettazione della licenza e delle avvertenze d’uso.');
    const record = {
      licenseVersion: document.metadata.version, documentHash: document.documentHash,
      acceptedAt: new Date().toISOString(), acceptedTerms: true, appVersion: this.appVersion
    };
    fs.mkdirSync(path.dirname(this.acceptancePath), { recursive: true });
    const pending = this.acceptancePath + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(pending, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(pending, this.acceptancePath);
    } finally { fs.rmSync(pending, { force: true }); }
    return this.state();
  }
}
module.exports = { LicenseStore };
