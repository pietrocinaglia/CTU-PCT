'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const xmlSchema = require('./xml-schema');
const BUNDLED_ARCHIVE = path.join(__dirname, '../../config/schemas/XSD_SICI_20260508.zip');
const BUNDLED_SHA256 = 'c59c825e1c55350e11c327ddd3f74160237bd6bf55cb9083ecf3dca43330cc0b';

function ensureBundledSchemas(runtimeDir, { archivePath = BUNDLED_ARCHIVE } = {}) {
  const selected = xmlSchema.schemaStatus(runtimeDir);

  if (selected.loaded) return { ...selected, unchanged: true };
  const bytes = fs.readFileSync(archivePath);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== BUNDLED_SHA256) {
    throw new Error('L’archivio XSD incluso nell’app non corrisponde alla versione ministeriale prevista. Importa gli schemi dalle Impostazioni.');
  }

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-bundled-xsd-'));
  try {
    const localArchive = path.join(temporary, path.basename(archivePath));
    fs.writeFileSync(localArchive, bytes, { mode: 0o600 });
    return xmlSchema.importSchemas(localArchive, runtimeDir, {
      bundled: true,
      origin: 'Schemi ministeriali inclusi nell’app — maggio 2026',
      originVerifiedOnline: false,
      sourcePageUrl: 'https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC4871',
      archiveUrl: 'https://pst.giustizia.it/PST/resources/cms/documents/XSD_SICI_20260508.zip',
      archiveDate: '2026-05-08', releaseDate: '2026-05-12',
    });
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
module.exports = { BUNDLED_ARCHIVE, BUNDLED_SHA256, ensureBundledSchemas };
