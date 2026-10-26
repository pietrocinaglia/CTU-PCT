'use strict';
const aruba = require('./arss');
const infocert = require('./infocert');
const namirial = require('./namirial');

const providers = { aruba, infocert, namirial };
function get(name) {
  const p = providers[String(name || '').toLowerCase()];
  if (!p) throw new Error(`Provider di firma non supportato: ${name}`);
  return p;
}
function configFor(name, integrations) {
  if (name === 'aruba') return integrations.arss || {};
  return integrations[name] || {};
}
function enabledConfig(name, integrations = {}) {
  get(name);
  const config = configFor(name, integrations);
  if (config.enabled !== true) throw new Error('Provider di firma disattivato. Attivalo in Impostazioni e salva la configurazione.');
  return config;
}
async function health(name, integrations) { return get(name).health(enabledConfig(name, integrations)); }
function createSession(name, baseDir, integrations) {
  enabledConfig(name, integrations);
  return get(name).createSession(baseDir);
}
async function signBatch(name, payload, integrations) { return get(name).signBatch(payload, enabledConfig(name, integrations)); }
async function prepare(name, payload, integrations) {
  const config = enabledConfig(name, integrations);
  const p = get(name); if (!p.prepare) return {};
  return p.prepare(payload, config);
}
async function challenge(name, payload, integrations) {
  const config = enabledConfig(name, integrations);
  const p = get(name); if (!p.challenge) return {};
  return p.challenge(payload, config);
}
async function listOtps(name, payload, integrations) {
  const config = enabledConfig(name, integrations);
  const p = get(name); if (!p.listOtps) return [];
  return p.listOtps(payload, config);
}
async function sendOtp(name, payload, integrations) {
  const config = enabledConfig(name, integrations);
  const p = get(name); if (!p.sendOtpBySms) throw new Error('Invio OTP non supportato dal provider selezionato.');
  return p.sendOtpBySms(payload, config);
}
module.exports = { providers, get, health, createSession, signBatch, prepare, challenge, listOtps, sendOtp };
