'use strict';
const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, clipboard, Menu } = require('electron');
const fs = require('fs');
const { configureSystemTrust } = require('./net/system-ca');
const os = require('os');
const path = require('path');
const APP_ICON = path.join(__dirname, '..', 'assets', 'app-icon-master.png');
const pct = require('./core/pct');
const { runLocalEnvelopeTest } = require('./core/envelope-local');
const xmlSchema = require('./core/xml-schema');
const startupData = require('./core/startup-data');
const pstCatalog = require('./providers/pst-catalog');
const { writeTraceArtifacts } = require('./providers/pst-trace');
const signing = require('./providers/signing');
const { ProfileStore } = require('./profiles/store');
const { LicenseStore } = require('./core/license');

app.commandLine.appendSwitch('lang', 'it');

const systemTrustStatus = configureSystemTrust();

const pctProfile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'pct-profile.json'), 'utf8'));
const professionalProfileSchema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'professional-profile-schema.json'), 'utf8'));
const integrationDefaults = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'integrations.json'), 'utf8'));
let runtimeDir = null;
let lastPstDiagnostics = null;
let schemaOperation = false;
let startupOperation = null;

async function withSchemaOperation(action) {
  if (schemaOperation) throw new Error('Importazione XSD già in corso. Attendi il termine dell’operazione.');
  schemaOperation = true;
  try { return await action(); } finally { schemaOperation = false; }
}

function getRuntimeDir() {
  if (!runtimeDir) {
    const root = app.isReady() ? app.getPath('userData') : path.join(os.tmpdir(), 'ctu-pct-desktop');
    runtimeDir = path.join(root, 'runtime');
    fs.mkdirSync(runtimeDir, { recursive: true });
  }
  return runtimeDir;
}

function licenseStore() {
  return new LicenseStore({
    licensePath: path.join(__dirname, '..', 'LICENSE.txt'),
    italianPath: path.join(__dirname, '..', 'LICENSE.it.txt'),
    noticePath: path.join(__dirname, '..', 'AVVERTENZE.txt'),
    metadataPath: path.join(__dirname, '..', 'config', 'license-info.json'),
    acceptancePath: path.join(app.getPath('userData'), 'license-acceptance.json'),
    appVersion: app.getVersion()
  });
}

const publicChannels = new Set(['app:info', 'app:open-licenses', 'app:open-license-source', 'app:quit', 'license:state', 'license:accept']);
function registerIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!publicChannels.has(channel)) licenseStore().requireAccepted();
    return handler(event, ...args);
  });
}

function professionalProfilesPath() { return path.join(app.getPath('userData'), 'professional-profiles.json'); }
function professionalProfileStore() { return new ProfileStore(professionalProfilesPath()); }

function settingsPath() { return path.join(app.getPath('userData'), 'integrations.user.json'); }
function secretsPath() { return path.join(app.getPath('userData'), 'integrations.secrets'); }

function deepMerge(base, override) {
  return {
    debugMode: typeof override?.debugMode === 'boolean' ? override.debugMode : !!base.debugMode,
    signing: { ...(base.signing || {}), ...((override || {}).signing || {}), defaultProvider: 'external' },
    pst: { ...(base.pst || {}), ...((override || {}).pst || {}) },
    arss: { ...(base.arss || {}), ...((override || {}).arss || {}) },
    infocert: { ...(base.infocert || {}), ...((override || {}).infocert || {}) },
    namirial: { ...(base.namirial || {}), ...((override || {}).namirial || {}) }
  };
}

function loadUserSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch { return {}; }
}

function loadSecrets() {
  try {
    const data = fs.readFileSync(secretsPath());
    const plain = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(data) : data.toString('utf8');
    return JSON.parse(plain);
  } catch { return {}; }
}

function getIntegrationsInternal() {
  const merged = deepMerge(integrationDefaults, loadUserSettings());
  const secrets = loadSecrets();
  if (secrets.pstClientP12Passphrase) merged.pst.clientP12Passphrase = secrets.pstClientP12Passphrase;
  if (secrets.pstClientKeyPassphrase) merged.pst.clientKeyPassphrase = secrets.pstClientKeyPassphrase;
  if (secrets.infocertClientSecret) merged.infocert.clientSecret = secrets.infocertClientSecret;
  return merged;
}

function getIntegrationsPublic() {
  const cfg = getIntegrationsInternal();
  return {
    debugMode: !!cfg.debugMode,
    pst: { ...cfg.pst, clientP12Passphrase: '', clientKeyPassphrase: '', hasClientP12Passphrase: !!cfg.pst.clientP12Passphrase, hasClientKeyPassphrase: !!cfg.pst.clientKeyPassphrase },
    arss: { ...cfg.arss },
    infocert: { ...cfg.infocert, clientSecret: '', hasClientSecret: !!cfg.infocert.clientSecret },
    namirial: { ...cfg.namirial },
    signing: { ...cfg.signing }
  };
}

function saveIntegrations(payload = {}) {
  const previous = getIntegrationsInternal();
  const merged = deepMerge(integrationDefaults, payload);
  const secrets = {
    pstClientP12Passphrase: payload.pst?.clientP12Passphrase || (payload.pst?.keepClientP12Passphrase ? previous.pst.clientP12Passphrase : ''),
    pstClientKeyPassphrase: payload.pst?.clientKeyPassphrase || (payload.pst?.keepClientKeyPassphrase ? previous.pst.clientKeyPassphrase : ''),
    infocertClientSecret: payload.infocert?.clientSecret || (payload.infocert?.keepClientSecret ? previous.infocert.clientSecret : '')
  };
  if (merged.pst) {
    delete merged.pst.clientP12Passphrase;
    delete merged.pst.clientKeyPassphrase;
    delete merged.pst.keepClientP12Passphrase;
    delete merged.pst.keepClientKeyPassphrase;
  }
  if (merged.infocert) {
    delete merged.infocert.clientSecret;
    delete merged.infocert.keepClientSecret;
  }
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(merged, null, 2));
  const plain = JSON.stringify(secrets);
  const bytes = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(plain, 'utf8');
  fs.writeFileSync(secretsPath(), bytes);
  return getIntegrationsPublic();
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 920,
    minWidth: 980,
    minHeight: 740,
    title: 'CTU PCT',
    backgroundColor: '#f5f7fb',
    icon: APP_ICON,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  return win;
}

function showAbout() {
  const win = BrowserWindow.getAllWindows().find(window => !window.isDestroyed()) || createWindow();
  const show = () => { win.show(); win.focus(); win.webContents.send('app:show-about'); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', show); else show();
}

function installMenu() {
  const aboutItem = { id: 'about-ctu-pct', label: 'About CTU PCT', click: showAbout };
  const applicationMenu = process.platform === 'darwin' ? { label: 'CTU PCT', submenu: [
    aboutItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
    { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }
  ] } : { label: 'CTU PCT', submenu: [aboutItem, { type: 'separator' }, { role: 'quit' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([applicationMenu, { role: 'editMenu' },
    { label: 'Visualizza', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' }
  ]));
}

app.whenReady().then(() => {
  installMenu();
  if (process.platform === 'darwin' && app.dock && fs.existsSync(APP_ICON)) app.dock.setIcon(APP_ICON);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

registerIpc('app:info', () => {
  const { metadata } = licenseStore().document();
  return { name: 'CTU PCT', version: app.getVersion(), displayVersion: app.getVersion().replace(/\.0$/, ''), updatedYear: metadata.copyrightYear,
    author: metadata.author, license: metadata.shortName, originalSource: metadata.originalSource,
    tlsSystemTrust: systemTrustStatus };
});
registerIpc('license:state', () => licenseStore().state());
registerIpc('license:accept', (_event, payload) => licenseStore().accept(payload));
registerIpc('app:quit', () => { app.quit(); });
registerIpc('app:open-license-source', () => shell.openExternal('https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode.it'));
registerIpc('app:open-licenses', async () => {
  const candidates = [
    path.join(process.resourcesPath, 'CTU-PCT-Licenze.txt'),
    path.join(__dirname, '..', 'THIRD_PARTY_LICENSES.txt')
  ];
  const source = candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
  if (!source) throw new Error('File delle licenze non disponibile.');
  const out = path.join(app.getPath('userData'), 'CTU-PCT-Licenze.txt');
  fs.copyFileSync(source, out);
  const message = await shell.openPath(out);
  if (message) throw new Error(message);
  return { ok: true, path: out };
});

registerIpc('profile:get', () => {
  const schema = xmlSchema.schemaStatus(getRuntimeDir());
  return { ...pctProfile, ...(schema.loaded ? schema.profile : {}), schemaLoaded: schema.loaded };
});
registerIpc('professional-profiles:schema', () => professionalProfileSchema);
registerIpc('professional-profiles:list', () => professionalProfileStore().list());
registerIpc('professional-profiles:save', (_e, payload) => professionalProfileStore().save(payload));
registerIpc('professional-profiles:delete', (_e, id) => professionalProfileStore().delete(id));
registerIpc('settings:get', () => getIntegrationsPublic());
registerIpc('settings:save', (_e, payload) => saveIntegrations(payload));
registerIpc('settings:debug-mode', (_e, enabled) => {
  const settings = { ...loadUserSettings(), debugMode: enabled === true };
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), { mode: 0o600 });
  return { debugMode: settings.debugMode };
});
registerIpc('startup:data', () => startupData.cachedStartupData(getRuntimeDir()));
registerIpc('startup:refresh', () => {
  if (!startupOperation) startupOperation = startupData.refreshStartupData(getRuntimeDir(), getIntegrationsInternal().pst)
    .finally(() => { startupOperation = null; });
  return startupOperation;
});
registerIpc('file:pick', async (_e, opts) => {
  const r = await dialog.showOpenDialog({
    properties: opts?.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: opts?.filters || []
  });
  return r.canceled ? [] : r.filePaths;
});

registerIpc('pst:health', () => pstCatalog.health(getIntegrationsInternal().pst));
registerIpc('pst:diagnostics', async () => {
  const result = await pstCatalog.diagnose(getIntegrationsInternal().pst, getRuntimeDir());
  result.runtime = {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    macOS: process.platform === 'darwin' ? os.release() : '',
    electron: process.versions.electron || '',
    node: process.versions.node || '',
    systemTrust: systemTrustStatus
  };
  result.reportText += `\n\nRuntime app:\nVersione CTU PCT: ${result.runtime.appVersion}\nPiattaforma: ${result.runtime.platform} ${result.runtime.arch}${result.runtime.macOS ? ` · Darwin ${result.runtime.macOS}` : ''}\nElectron: ${result.runtime.electron || '—'}\nNode: ${result.runtime.node || '—'}\nTrust store sistema: ${systemTrustStatus.applied ? 'applicato' : 'non applicato'} · CA sistema ${systemTrustStatus.system || 0} · CA totali ${systemTrustStatus.total || 0}${systemTrustStatus.error ? ` · errore: ${systemTrustStatus.error}` : ''}`;
  lastPstDiagnostics = result;
  return result;
});
registerIpc('pst:diagnostics-export', async (_e, payload) => {
  const text = String(payload?.text || '');
  if (!text) throw new Error('Report diagnostico vuoto.');
  const suggested = `CTU-PCT-Diagnostica-PST-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`;
  const r = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('downloads'), suggested), filters: [{ name: 'File di testo', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return { canceled: true };
  fs.writeFileSync(r.filePath, text, 'utf8');
  let attachmentsPath = '';
  if (lastPstDiagnostics?.artifacts?.length && text === lastPstDiagnostics.reportText) {
    attachmentsPath = path.join(path.dirname(r.filePath), `${path.basename(r.filePath, path.extname(r.filePath))}-allegati`);
    writeTraceArtifacts(lastPstDiagnostics.artifacts, attachmentsPath);
  }
  return { canceled: false, path: r.filePath, attachmentsPath };
});
registerIpc('office:list', (_e, payload) => pstCatalog.listOffices(payload?.query || '', getRuntimeDir(), getIntegrationsInternal().pst, { force: !!payload?.force, cacheOnly: !payload?.force }));
registerIpc('office:resolve', (_e, office) => pstCatalog.resolveOffice(office, getRuntimeDir(), getIntegrationsInternal().pst));

registerIpc('signer:health', (_e, { provider }) => signing.health(provider, getIntegrationsInternal()));
registerIpc('signer:session-create', (_e, { provider }) => signing.createSession(provider, getRuntimeDir(), getIntegrationsInternal()));
registerIpc('signer:prepare', (_e, { provider, payload }) => signing.prepare(provider, payload, getIntegrationsInternal()));
registerIpc('signer:challenge', (_e, { provider, payload }) => signing.challenge(provider, payload, getIntegrationsInternal()));
registerIpc('signer:otp-list', (_e, { provider, payload }) => signing.listOtps(provider, payload, getIntegrationsInternal()));
registerIpc('signer:otp-send', (_e, { provider, payload }) => signing.sendOtp(provider, payload, getIntegrationsInternal()));
registerIpc('signer:sign-batch', (_e, { provider, payload }) => signing.signBatch(provider, payload, getIntegrationsInternal()));

registerIpc('xml:generate-temp', (_e, caseData) => {
  const schema = xmlSchema.schemaStatus(getRuntimeDir());
  if (!schema.loaded) throw new Error(schema.message);
  const xml = pct.generateDatiAttoXml(caseData, { ...pctProfile, ...schema.profile });
  const validation = xmlSchema.requireValidXml(xml, { schemaPath: schema.entryPath, schemaRoot: schema.schemaRoot });
  const dir = path.join(getRuntimeDir(), 'generated');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `DatiAtto-${Date.now()}.xml`);
  fs.writeFileSync(out, xml, 'utf8');
  return { path: out, validation };
});
registerIpc('schema:status', () => xmlSchema.schemaStatus(getRuntimeDir()));
registerIpc('schema:import', () => withSchemaOperation(async () => {
  const r = await dialog.showOpenDialog({ title: 'Importa gli XSD scaricati dal PST', properties: ['openFile'],
    filters: [{ name: 'Archivio XSD PST o Professionista.xsd', extensions: ['zip', 'xsd'] }] });
  if (r.canceled || !r.filePaths?.[0]) return { canceled: true };
  return { canceled: false, ...xmlSchema.importSchemas(r.filePaths[0], getRuntimeDir()) };
}));
registerIpc('clipboard:copy-text', (_e, text) => { clipboard.writeText(String(text)); return { ok: true }; });

registerIpc('signature:inspect', (_e, payload) => pct.inspectCades(payload.path, { requirePdf: !!payload.requirePdf }));
registerIpc('signature:copy-without-revocation', async (_e, payload) => {
  const source = payload?.path;
  if (!source || !fs.existsSync(source)) throw new Error('Firma originale non disponibile.');
  const suggestedName = path.basename(source).replace(/\.p7m$/i, '') + '-senza-revoca.p7m';
  const result = await dialog.showSaveDialog({ title: 'Salva copia senza dati di revoca', defaultPath: suggestedName,
    filters: [{ name: 'Firma CAdES', extensions: ['p7m'] }] });
  if (result.canceled || !result.filePath) return { canceled: true };
  const prepared = pct.prepareCadesForPct(source, { outputPath: result.filePath });
  return { canceled: false, path: result.filePath, audit: prepared.audit };
});
registerIpc('cades:read', (_e, payload) => {
  const dir = path.join(getRuntimeDir(), 'reader');
  fs.mkdirSync(dir, { recursive: true });
  return pct.inspectCadesDetailed(payload.path, dir);
});
registerIpc('cades:preview', (_e, payload) => {
  if (!payload?.path || !fs.existsSync(payload.path)) throw new Error('Contenuto estratto non disponibile.');
  const stat = fs.statSync(payload.path);
  if (stat.size > 24 * 1024 * 1024) return { ok: false, tooLarge: true, size: stat.size };
  const data = fs.readFileSync(payload.path);
  return { ok: true, data: data.toString('base64'), size: stat.size };
});
registerIpc('file:open-local', async (_e, payload) => {
  if (!payload?.path || !fs.existsSync(payload.path)) throw new Error('File non disponibile.');
  const message = await shell.openPath(payload.path);
  if (message) throw new Error(message);
  return { ok: true };
});
registerIpc('file:save-copy', async (_e, payload) => {
  if (!payload?.path || !fs.existsSync(payload.path)) throw new Error('File non disponibile.');
  const r = await dialog.showSaveDialog({ defaultPath: payload.suggestedName || path.basename(payload.path), title: 'Estrai file originale' });
  if (r.canceled || !r.filePath) return null;
  fs.copyFileSync(payload.path, r.filePath);
  return { ok: true, path: r.filePath };
});
registerIpc('file:compare', (_e, payload) => {
  const a = payload?.pathA, b = payload?.pathB;
  if (!a || !b || !fs.existsSync(a) || !fs.existsSync(b)) throw new Error('File da confrontare non disponibile.');
  const sa = fs.statSync(a), sb = fs.statSync(b);
  if (sa.size !== sb.size) return { equal: false, sizeA: sa.size, sizeB: sb.size };
  const crypto = require('crypto');
  const ha = crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex');
  const hb = crypto.createHash('sha256').update(fs.readFileSync(b)).digest('hex');
  return { equal: ha === hb, sha256A: ha, sha256B: hb, sizeA: sa.size, sizeB: sb.size };
});
registerIpc('envelope:build', async (_e, payload) => {
  const professional = professionalProfileStore().list().find(profile => profile.id === payload.caseData?.professionalProfileId);
  if (!professional) throw new Error('Seleziona un profilo professionista valido prima di generare la busta.');
  payload = { ...payload, caseData: { ...payload.caseData, professionalFiscalCode: professional.fiscalCode } };
  const schema = xmlSchema.schemaStatus(getRuntimeDir());
  if (!schema.loaded) throw new Error(schema.message);
  let outDir = payload.outDir;
  if (!outDir) {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Scegli dove salvare Atto.enc' });
    if (r.canceled) return null;
    outDir = r.filePaths[0];
  }
  const label = String(payload.caseData?.envelopeName || `CTU-RG-${payload.caseData?.rg || ''}-${payload.caseData?.year || ''}`)
    .normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 90) || 'CTU';
  outDir = path.join(outDir, `${label}-${Date.now()}-${require('crypto').randomUUID().slice(0, 8)}`);
  return pct.writeEnvelope({ ...payload, outDir, profile: { ...pctProfile, ...schema.profile }, schemaPath: schema.entryPath, schemaRoot: schema.schemaRoot });
});
registerIpc('envelope:test-local', async () => {
  const input = await dialog.showOpenDialog({ properties: ['openFile'], title: 'Seleziona Atto.msg per il collaudo locale', filters: [{ name: 'Busta MIME', extensions: ['msg'] }] });
  if (input.canceled || !input.filePaths?.[0]) return { canceled: true };
  const output = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Scegli dove salvare il collaudo locale' });
  if (output.canceled || !output.filePaths?.[0]) return { canceled: true };
  return runLocalEnvelopeTest({ msgPath: input.filePaths[0], outDir: output.filePaths[0] });
});
