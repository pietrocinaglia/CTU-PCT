'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const CTU_NAMESPACE = 'http://schemi.processotelematico.giustizia.it/sicid/professionista/v2';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function runXml(args) {
  const r = spawnSync('/usr/bin/xmllint', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 20000 });
  if (r.error) throw new Error('Validatore XSD (xmllint) non disponibile o non terminato.');
  return r;
}
function rejectEntities(text, name) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error(`${name}: dichiarazioni DTD o entità non ammesse nella validazione XSD.`);
}
function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
function safeXmlText(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.includes(0)) throw new Error(`${path.basename(file)}: usare XML in UTF-8.`);
  const text = bytes.toString('utf8');
  rejectEntities(text, path.basename(file));
  return text;
}
function schemaGraph(entryPath, root) {
  entryPath = fs.realpathSync(entryPath);
  root = fs.realpathSync(root || path.dirname(path.dirname(entryPath)));
  const files = new Map();
  function visit(file) {
    file = fs.realpathSync(file);
    if (!inside(root, file)) throw new Error('Uno schema importato esce dalla cartella degli XSD.');
    if (files.has(file)) return;
    if (files.size > 1000) throw new Error('Troppi schemi collegati.');
    const text = safeXmlText(file);
    files.set(file, { relativePath: path.relative(root, file).split(path.sep).join('/'), sha256: sha(Buffer.from(text)) });

    const markup = text.replace(/<!--[\s\S]*?-->/g, '');
    for (const match of markup.matchAll(/<(?:[\w.-]+:)?(?:import|include|redefine)\b[^>]*>/g)) {
      const location = match[0].match(/\bschemaLocation\s*=\s*(['"])(.*?)\1/s)?.[2];
      if (!location) throw new Error(`${path.basename(file)}: import senza schemaLocation locale.`);
      if (/^[A-Za-z][A-Za-z0-9+.-]*:|^[/\\]|[&]/.test(location)) throw new Error('Gli XSD devono avere import locali, senza accessi alla rete.');
      if (location.includes('\\')) throw new Error('Gli XSD contengono percorsi Windows. Importare lo ZIP per normalizzarli nella copia locale.');
      const dependency = path.resolve(path.dirname(file), location);
      if (!inside(root, dependency) || !fs.existsSync(dependency)) throw new Error(`${path.basename(file)}: schema collegato mancante: ${location}`);
      visit(dependency);
    }
  }
  visit(entryPath);
  const fingerprints = [...files.values()].sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));
  return { root, entryPath, files: fingerprints, bundleSha256: sha(Buffer.from(JSON.stringify(fingerprints))) };
}
function validateXml(xml, { schemaPath, schemaRoot } = {}) {
  if (!schemaPath) return { checked: false, valid: false, message: 'XSD ministeriali non caricati. Importa gli schemi PST nelle Impostazioni.' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctu-pct-xsd-'));
  try {
    const buffer = Buffer.isBuffer(xml) ? xml : Buffer.from(String(xml), 'utf8');
    if (buffer.includes(0)) throw new Error('DatiAtto.xml deve essere codificato in UTF-8.');
    rejectEntities(buffer.toString('utf8'), 'DatiAtto.xml');
    const graph = schemaGraph(schemaPath, schemaRoot);
    const document = path.join(dir, 'DatiAtto.xml');
    fs.writeFileSync(document, buffer, { mode: 0o600 });
    const r = runXml(['--nonet', '--noout', '--schema', graph.entryPath, document]);
    const diagnostics = String(r.stderr || '').split(dir).join('[temporaneo]').trim().slice(0, 6000);
    return { checked: true, valid: r.status === 0, schemaCompiled: r.status === 0 || r.status === 3,
      schemaPath: graph.entryPath, schemaSha256: sha(fs.readFileSync(graph.entryPath)), bundleSha256: graph.bundleSha256,
      documentSha256: sha(buffer), schemaFiles: graph.files, diagnostics,
      message: r.status === 0 ? 'DatiAtto.xml conforme agli XSD caricati.' : 'DatiAtto.xml non conforme agli XSD caricati.' };
  } catch (e) { return { checked: false, valid: false, message: e.message }; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function requireValidXml(xml, options) {
  const report = validateXml(xml, options);
  if (!report.valid) throw new Error(`${report.message}${report.diagnostics ? '\n' + report.diagnostics : ''}`);
  return report;
}
function schemaProfile(entryPath) {
  const query = expression => {
    const r = runXml(['--nonet', '--xpath', expression, entryPath]);
    if (r.status !== 0) throw new Error('Impossibile leggere la struttura del profilo CTU dagli XSD.');
    return r.stdout.trim();
  };
  const root = "//*[local-name()='element' and @name='DepositoSemplice']";
  const base = query(`string(${root}//*[local-name()='extension']/@base)`)
    || query(`string(${root}//*[local-name()='element' and @ref][1]/@ref)`);
  const event = query(`string(${root}//*[local-name()='element' and @name='deposito']//*[local-name()='element' and @ref][1]/@ref)`);
  const namespaceOf = qname => {
    const prefix = qname.match(/^([A-Za-z_][A-Za-z0-9_.-]*):[A-Za-z_][A-Za-z0-9_.-]*$/)?.[1];
    if (!prefix) throw new Error('Profilo CTU degli XSD non supportato dal generatore.');
    const value = query(`string(/*/namespace::*[name()='${prefix}'])`);
    if (!value.startsWith('http://schemi.processotelematico.giustizia.it/')) throw new Error('Namespace del profilo CTU non riconosciuto.');
    return value;
  };
  return { rootElement: 'DepositoSemplice', professionalNamespace: CTU_NAMESPACE,
    actsNamespace: namespaceOf(base), eventsNamespace: namespaceOf(event) };
}
function schemaFiles(root) {
  const files = [];
  function visit(dir, depth = 0) {
    if (depth > 12 || files.length > 2000) throw new Error('Cartella XSD troppo grande.');
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Collegamenti simbolici non ammessi negli schemi.');
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file, depth + 1);
      else if (/\.xsd$/i.test(entry.name)) files.push(file);
    }
  }
  visit(root);
  return files;
}
function extractZip(archivePath, target) {
  if (fs.statSync(archivePath).size > 12 * 1024 * 1024) throw new Error('Archivio XSD troppo grande.');
  const list = spawnSync('/usr/bin/unzip', ['-Z1', archivePath], { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  if (list.status !== 0) throw new Error('Archivio ZIP non leggibile.');
  const entries = list.stdout.trim().split(/\r?\n/);
  if (entries.length > 2500 || entries.some(n => !n || /^[\/\\]|^[A-Za-z]:|\\|(?:^|\/)\.\.(?:\/|$)|[\x00-\x1f]/.test(n))) throw new Error('Percorsi non sicuri nell’archivio XSD.');
  if (new Set(entries.map(n => n.toLowerCase())).size !== entries.length) throw new Error('Nomi duplicati nell’archivio XSD.');
  const info = spawnSync('/usr/bin/unzip', ['-Z', '-l', archivePath], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  if (info.status !== 0 || /^l[rwx-]{9}/m.test(info.stdout)) throw new Error('Archivio con collegamenti simbolici non ammesso.');
  const sizes = [...info.stdout.matchAll(/^[d-][rwx-]{9}\s+\S+\s+\S+\s+(\d+)\s/gm)].map(m => Number(m[1]));
  if (!sizes.length || sizes.reduce((a, b) => a + b, 0) > 48 * 1024 * 1024) throw new Error('Dimensione estratta degli XSD non ammessa.');
  const r = spawnSync('/usr/bin/unzip', ['-qq', archivePath, '*.xsd', '-d', target], { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 20000 });
  if (r.status !== 0) throw new Error('Estrazione degli XSD fallita.');
}
function saveManifest(manifest, schemasDir) {
  const writeAtomic = file => {
    const pending = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(pending, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    fs.renameSync(pending, file);
  };
  writeAtomic(path.join(manifest.schemaRoot, 'manifest.json'));
  writeAtomic(path.join(schemasDir, 'selected.json'));
}
function importSchemas(sourcePath, runtimeDir, provenance = {}) {
  const schemasDir = path.join(runtimeDir, 'schemas');
  fs.mkdirSync(schemasDir, { recursive: true, mode: 0o700 });
  if (/\.zip$/i.test(sourcePath) && fs.existsSync(sourcePath)) {
    const existing = schemaStatus(runtimeDir);
    if (existing.loaded && existing.archiveSha256 === sha(fs.readFileSync(sourcePath))) {
      const { loaded, ...manifest } = existing;
      if (provenance.originVerifiedOnline) Object.assign(manifest, provenance);
      saveManifest(manifest, schemasDir);
      return { loaded: true, ...manifest, unchanged: true };
    }
  }
  const target = fs.mkdtempSync(path.join(schemasDir, 'pst-'));
  try {
    let entryPath, archiveSha256 = '', sourceRoot;
    const stat = fs.statSync(sourcePath);
    if (stat.isFile() && /\.zip$/i.test(sourcePath)) {
      archiveSha256 = sha(fs.readFileSync(sourcePath));
      extractZip(sourcePath, target);

      for (const file of schemaFiles(target)) {
        const original = safeXmlText(file);
        const normalized = original.replace(/(\bschemaLocation\s*=\s*['"])([^'"]+)(['"])/g,
          (_m, a, value, b) => a + value.replaceAll('\\', '/') + b);
        if (normalized !== original) fs.writeFileSync(file, normalized);
      }
      const candidates = schemaFiles(target).filter(f => /(?:^|[\/])sicid_v2[\/]Professionista\.xsd$/i.test(f));
      if (candidates.length !== 1) throw new Error('Lo ZIP deve contenere sicid_v2/Professionista.xsd e tutti gli schemi collegati.');
      entryPath = candidates[0]; sourceRoot = target;
    } else {
      if (!stat.isFile() || !/Professionista\.xsd$/i.test(sourcePath)) throw new Error('Seleziona lo ZIP PST oppure sicid_v2/Professionista.xsd.');
      const graph = schemaGraph(sourcePath);
      for (const f of graph.files) {
        const destination = path.join(target, f.relativePath);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(path.join(graph.root, f.relativePath), destination);
      }
      entryPath = path.join(target, path.relative(graph.root, graph.entryPath)); sourceRoot = target;
    }
    const ns = runXml(['--nonet', '--xpath', 'string(/*/@targetNamespace)', entryPath]);
    if (ns.status !== 0 || ns.stdout.trim() !== CTU_NAMESPACE) throw new Error('Namespace CTU sicid/professionista/v2 non corrispondente.');
    const graph = schemaGraph(entryPath, sourceRoot);
    const profile = schemaProfile(entryPath);
    const probe = validateXml('<probe/>', { schemaPath: entryPath, schemaRoot: sourceRoot });
    if (!probe.schemaCompiled) throw new Error(`Gli XSD non compilano: ${probe.message}\n${probe.diagnostics || ''}`);
    const manifest = { importedAt: new Date().toISOString(), sourceName: path.basename(sourcePath), archiveSha256,
      entryPath, schemaRoot: sourceRoot, namespace: CTU_NAMESPACE, bundleSha256: graph.bundleSha256, files: graph.files,
      profile, origin: 'Archivio locale dichiarato PST dall’utente', originVerifiedOnline: false, ...provenance };
    saveManifest(manifest, schemasDir);
    return { loaded: true, ...manifest };
  } catch (e) {
    fs.rmSync(target, { recursive: true, force: true });
    if (e.code === 'ENOENT') throw new Error('Gli XSD selezionati non sono disponibili. Seleziona nuovamente lo ZIP PST o Professionista.xsd.');
    throw e;
  }
}
function schemaStatus(runtimeDir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'schemas', 'selected.json'), 'utf8'));
    const graph = schemaGraph(manifest.entryPath, manifest.schemaRoot);
    if (manifest.bundleSha256 !== graph.bundleSha256) throw new Error('Gli XSD caricati sono stati modificati. Importali nuovamente dal PST.');
    return { loaded: true, ...manifest };
  } catch (e) {
    return { loaded: false, message: e.code === 'ENOENT' ? 'XSD ministeriali non caricati.' : e.message };
  }
}
module.exports = { CTU_NAMESPACE, validateXml, requireValidXml, importSchemas, schemaStatus, schemaProfile };
