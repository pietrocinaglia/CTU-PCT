'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const catalog = require('../providers/pst-catalog');
const xmlSchema = require('./xml-schema');
const { ensureBundledSchemas } = require('./bundled-schemas');
const fingerprint = items => crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex');

function cachedStartupData(runtimeDir, { catalogProvider = catalog, loadSchemas = ensureBundledSchemas } = {}) {
  const offices = catalogProvider.cachedOffices(runtimeDir);
  let schema;
  try { schema = loadSchemas(runtimeDir); }
  catch (error) { schema = { ...xmlSchema.schemaStatus(runtimeDir), message: error.message }; }
  return { firstRun: !offices.loaded && !fs.existsSync(path.join(runtimeDir, 'startup-data.json')),
    catalog: offices, schema };
}
async function refreshStartupData(runtimeDir, config, { catalogProvider = catalog, loadSchemas = ensureBundledSchemas } = {}) {
  const before = cachedStartupData(runtimeDir, { catalogProvider, loadSchemas });
  const results = await Promise.allSettled([
    catalogProvider.listOffices('', runtimeDir, config, { force: true }),
  ]);
  const after = cachedStartupData(runtimeDir, { catalogProvider, loadSchemas });
  const officeResult = results[0];
  const offline = officeResult.status === 'rejected' || /cache offline/i.test(officeResult.value?.source || '');
  const updates = {
    catalog: { ok: !offline, available: after.catalog.loaded,
      changed: !offline && (before.catalog.contentSha256 || fingerprint(before.catalog.items)) !== (after.catalog.contentSha256 || fingerprint(after.catalog.items)),
      message: officeResult.status === 'rejected' ? officeResult.reason.message : (officeResult.value.warnings || []).join(' · ') },
    schema: { ok: after.schema.loaded, available: after.schema.loaded,
      changed: before.schema.bundleSha256 !== after.schema.bundleSha256,
      message: after.schema.loaded ? '' : after.schema.message },
  };
  const result = { ...after, firstRun: before.firstRun, checkedAt: new Date().toISOString(), updates,
    ok: updates.catalog.ok && updates.schema.ok, usable: after.catalog.loaded && after.schema.loaded };
  fs.mkdirSync(runtimeDir, { recursive: true });
  const stateFile = path.join(runtimeDir, 'startup-data.json');
  const pending = stateFile + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(pending, JSON.stringify({ checkedAt: result.checkedAt, updates }, null, 2), { mode: 0o600 });
  fs.renameSync(pending, stateFile);
  return result;
}
module.exports = { cachedStartupData, refreshStartupData };
