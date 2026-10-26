'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function normalizeText(v) { return String(v ?? '').trim(); }
function normalizeCf(v) { return normalizeText(v).toUpperCase(); }

function validateFiscalCode(value) {
  const cf = normalizeCf(value);

  return /^(?:[0-9A-Z]{14,16}|[0-9]{11})$/.test(cf);
}

function validateProfile(input = {}) {
  const p = {
    id: normalizeText(input.id) || crypto.randomUUID(),
    surname: normalizeText(input.surname),
    name: normalizeText(input.name),
    fiscalCode: normalizeCf(input.fiscalCode),
    address: {
      street: normalizeText(input.address?.street),
      zip: normalizeText(input.address?.zip),
      city: normalizeText(input.address?.city),
      province: normalizeText(input.address?.province).toUpperCase(),
      country: normalizeText(input.address?.country).toUpperCase()
    },
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const errors = [];
  if (!p.surname) errors.push('Cognome obbligatorio.');
  if (!p.fiscalCode) errors.push('Codice fiscale obbligatorio.');
  else if (!validateFiscalCode(p.fiscalCode)) errors.push('Codice fiscale non conforme al tipo ministeriale CodiceFiscale.');

  const addrValues = Object.values(p.address);
  const anyAddress = addrValues.some(Boolean);
  if (anyAddress && addrValues.some(v => !v)) {
    errors.push('L’indirizzo è facoltativo, ma se compilato richiede via, CAP, località, provincia e nazione.');
  }

  if (errors.length) {
    const e = new Error(errors.join(' '));
    e.validationErrors = errors;
    throw e;
  }

  return p;
}

function displayLabel(profile) {
  const surname = normalizeText(profile?.surname).toUpperCase();
  const name = normalizeText(profile?.name).toUpperCase();
  const cf = normalizeCf(profile?.fiscalCode);
  return `${surname}${name ? ` ${name}` : ''} (${cf})`;
}

class ProfileStore {
  constructor(filePath) { this.filePath = filePath; }

  _read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }

  _write(items) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(items, null, 2));
  }

  list() {
    return this._read()
      .map(p => ({ ...p, label: displayLabel(p) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  }

  get(id) { return this.list().find(p => p.id === id) || null; }

  save(input) {
    const items = this._read();
    const existingIndex = input?.id ? items.findIndex(p => p.id === input.id) : -1;
    const existing = existingIndex >= 0 ? items[existingIndex] : null;
    const validated = validateProfile({ ...existing, ...input, createdAt: existing?.createdAt || input?.createdAt });
    if (existingIndex >= 0) items[existingIndex] = validated;
    else items.push(validated);
    this._write(items);
    return { ...validated, label: displayLabel(validated) };
  }

  delete(id) {
    const items = this._read();
    const next = items.filter(p => p.id !== id);
    if (next.length === items.length) return false;
    this._write(next);
    return true;
  }
}

module.exports = { ProfileStore, validateProfile, validateFiscalCode, displayLabel };
