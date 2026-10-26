#!/usr/bin/env node

'use strict';
const fs = require('fs');
const path = require('path');
const pct = require('../src/core/pct');
const { validateXml } = require('../src/core/xml-schema');

const [inputPath, schemaPath, reportPath] = process.argv.slice(2);
if (!inputPath || !schemaPath) {
  console.error('Uso: npm run test:xml -- DatiAtto.xml[.p7m] /cartella/sicid_v2/Professionista.xsd [report.json]');
  process.exitCode = 2;
} else {
  try {
    const input = fs.readFileSync(inputPath);
    const signed = !input.toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('<');
    const prepared = signed ? pct.prepareCadesForPct(inputPath) : null;
    const validation = validateXml(prepared ? prepared.content : input, { schemaPath: path.resolve(schemaPath) });
    const report = { inputName: path.basename(inputPath), generatedAt: new Date().toISOString(),
      signed, signature: prepared?.audit || null, xmlValidation: validation, acceptedByPst: false };
    const text = JSON.stringify(report, null, 2) + '\n';
    if (reportPath) fs.writeFileSync(reportPath, text, { flag: 'wx', mode: 0o600 });
    console.log(text);
    process.exitCode = validation.valid ? 0 : 1;
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
