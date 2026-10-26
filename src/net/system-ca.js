'use strict';

const tls = require('node:tls');

function configureSystemTrust() {
  const result = {
    supported: false,
    applied: false,
    bundled: 0,
    system: 0,
    total: 0,
    error: ''
  };

  if (typeof tls.getCACertificates !== 'function' || typeof tls.setDefaultCACertificates !== 'function') {
    return result;
  }

  result.supported = true;
  try {
    const bundled = tls.getCACertificates('bundled') || [];
    const system = tls.getCACertificates('system') || [];
    const merged = [...new Set([...bundled, ...system])];
    result.bundled = bundled.length;
    result.system = system.length;
    result.total = merged.length;
    if (merged.length) {
      tls.setDefaultCACertificates(merged);
      result.applied = true;
    }
  } catch (e) {
    result.error = e?.message || String(e);
  }
  return result;
}

module.exports = { configureSystemTrust };
