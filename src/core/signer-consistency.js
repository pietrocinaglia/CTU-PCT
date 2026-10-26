'use strict';

(function () {
  function normalizeFiscalIdentifier(value) {
    const identifier = String(value || '').trim().toUpperCase().replace(/^(?:TINIT-|TAXIT-|IT:)/, '');
    return /^(?:[0-9A-Z]{14,16}|[0-9]{11})$/.test(identifier) ? identifier : '';
  }

  function evaluateDocument(label, signatures, expectedFiscalCode) {
    const expected = normalizeFiscalIdentifier(expectedFiscalCode);
    const signers = Array.isArray(signatures) ? signatures : [];
    const fiscalCodes = signers.map(signer => normalizeFiscalIdentifier(signer.fiscalCode));
    if (!expected || !signers.length) return { label, status: 'unknown', fiscalCodes: [] };
    if (fiscalCodes.includes(expected)) return { label, status: 'match', fiscalCodes };
    if (fiscalCodes.some(code => !code)) return { label, status: 'unknown', fiscalCodes };
    return { label, status: 'mismatch', fiscalCodes };
  }

  function evaluateDocuments(expectedFiscalCode, documents) {
    const results = documents.map(document => evaluateDocument(document.label, document.signatures, expectedFiscalCode));
    const status = results.some(result => result.status === 'mismatch') ? 'mismatch'
      : results.length && results.every(result => result.status === 'match') ? 'match' : 'unknown';
    return { status, expectedFiscalCode: normalizeFiscalIdentifier(expectedFiscalCode), documents: results };
  }

  const api = { normalizeFiscalIdentifier, evaluateDocuments };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.ctuSignerConsistency = Object.freeze(api);
})();
