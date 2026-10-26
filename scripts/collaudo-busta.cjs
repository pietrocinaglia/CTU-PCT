'use strict';
const path = require('path');
const { runLocalEnvelopeTest } = require('../src/core/envelope-local');
const [msgPath, outDir] = process.argv.slice(2);
if (!msgPath || !outDir) {
  console.error('Uso: npm run test:envelope -- /percorso/Atto.msg /cartella/risultati');
  process.exitCode = 1;
} else {
  try {
    const result = runLocalEnvelopeTest({ msgPath: path.resolve(msgPath), outDir: path.resolve(outDir) });
    console.log(`Collaudo locale ${result.ok ? 'superato' : 'con controlli non superati'}. Report: ${result.paths.report}`);
    for (const check of result.checks) console.log(`${check.ok ? 'OK' : 'ERRORE'} · ${check.label}`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
