'use strict';

const PROVIDERS = {
  aruba: { label: 'Aruba Firma Remota', short: 'Aruba', badge: 'A', badgeClass: 'aruba-dot', subtitle: 'Remote Signing Server' },
  infocert: { label: 'InfoCert Firma Remota', short: 'InfoCert', badge: 'i', badgeClass: 'infocert-logo', subtitle: 'Sign API' },
  namirial: { label: 'Namirial Firma Remota', short: 'Namirial', badge: 'N', badgeClass: 'namirial-logo', subtitle: 'Signing Web Services' },
  external: { label: 'Firma esterna', short: 'Firma esterna', badge: '↗', badgeClass: 'external-logo', subtitle: 'Caricamento manuale .p7m' }
};

const state = {
  license: null,
  profile: null,
  professionalProfileSchema: null,
  professionalProfiles: [],
  selectedProfessionalProfileId: '',
  editingProfessionalProfileId: '',
  office: null,
  offices: [],
  main: null,
  attachments: [],
  dati: { path: null, signedPath: null, signature: null },
  reader: { sourcePath: null, report: null },
  settings: null,
  pstDiagnostics: null,
  pstSettingsOperation: null,
  schema: { loaded: false },
  schemaOperation: false,
  startupRefreshing: false,
  startup: null,
  signing: {
    provider: 'external',
    sessionDir: null,
    credentials: {
      aruba: { username: '', password: '' },
      infocert: { signerId: '', pin: '', certificateId: '', authType: '', transactionId: '' },
      namirial: { username: '', password: '', idOtp: -1, otpMethods: [] }
    }
  }
};

const $ = id => document.getElementById(id);
const base = p => p ? p.split(/[\\/]/).pop() : '';
const isP7m = p => !!p && p.toLowerCase().endsWith('.p7m');
const isPdf = p => !!p && p.toLowerCase().endsWith('.pdf');
const escHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const formatBytes = n => { const v = Number(n || 0); if (v < 1024) return `${v} B`; if (v < 1024*1024) return `${(v/1024).toFixed(1)} KB`; return `${(v/1024/1024).toFixed(v > 10*1024*1024 ? 1 : 2)} MB`; };
const cleanRemoteError = value => String(value?.message || value || '')
  .replace(/^Error invoking remote method (?:['"][^'"]+['"]|[^:]+):\s*/i, '')
  .replace(/^Error:\s*/i, '')
  .trim();
const friendlyPstError = value => {
  const raw = cleanRemoteError(value);
  if (/unable to verify the first certificate|issuer certificate|self signed certificate|certificate chain/i.test(raw)) {
    return 'Connessione sicura al Catalogo PST non riuscita. Riprova dopo aver riavviato l’app; se persiste usa “Verifica PST” nelle Impostazioni.';
  }
  return raw || 'Catalogo PST non raggiungibile.';
};

function providerEnabled(provider) {
  if (provider === 'external') return true;
  return !!PROVIDERS[provider] && state.settings?.[provider === 'aruba' ? 'arss' : provider]?.enabled === true;
}
function providerInfo() { return PROVIDERS[state.signing.provider] || PROVIDERS.external; }
function setProvider(provider) {
  if (provider !== state.signing.provider) clearSigningSecrets(state.signing.provider);
  state.signing.provider = providerEnabled(provider) ? provider : 'external';
  renderProvider();
  renderFiles();
  renderPreflight();
}
function renderProvider() {
  if (!providerEnabled(state.signing.provider)) {
    clearSigningSecrets(state.signing.provider);
    state.signing.provider = 'external';
  }
  const select = $('signatureProvider');
  if (select) {
    select.replaceChildren(new Option(PROVIDERS.external.label, 'external'));
    for (const [provider, info] of Object.entries(PROVIDERS)) {
      if (provider !== 'external' && providerEnabled(provider)) select.add(new Option(info.label, provider));
    }
  }
  const info = providerInfo();
  const external = state.signing.provider === 'external';
  if ($('signatureProvider')) $('signatureProvider').value = state.signing.provider;
  if ($('providerSummary')) $('providerSummary').textContent = info.label;
  if ($('providerPrivacyInfo')) $('providerPrivacyInfo').textContent = external
    ? 'Firma i documenti con il software che preferisci e ricarica i corrispondenti file .p7m nello step Documenti.'
    : `Le credenziali personali, PIN/password e OTP per ${info.short} restano solo in memoria durante la singola operazione e non vengono salvati.`;
  if ($('modalProviderBrand')) $('modalProviderBrand').innerHTML = `<span class="${info.badgeClass}">${escHtml(info.badge)}</span> ${escHtml(info.label)} · ${escHtml(info.subtitle)}`;
  if ($('externalSignatureNotice')) $('externalSignatureNotice').classList.toggle('hidden', !external);
  if ($('signatureCard')) $('signatureCard').classList.toggle('step-skipped', external);
  if ($('openSignModal')) { $('openSignModal').disabled = external; $('openSignModal').classList.toggle('hidden', external); }
  const step3 = document.querySelector('.step-nav[data-scroll="signatureCard"]');
  const step4 = document.querySelector('.step-nav[data-scroll="envelopeCard"]');
  if (step3) {
    step3.classList.toggle('step-disabled', external);
    step3.setAttribute('aria-disabled', external ? 'true' : 'false');
    const small = step3.querySelector('small');
    if (small) small.textContent = external ? 'Saltato · firma esterna' : 'Aruba · InfoCert · Namirial';
  }
  if (external && step3 && step4) {
    step3.classList.remove('active');
    step4.classList.add('active');
  } else if (!external && step3 && step4 && step4.classList.contains('active')) {
    step4.classList.remove('active');
    step3.classList.add('active');
  }
  const description = document.querySelector('#signatureCard .card-head p');
  if (description) description.textContent = external
    ? 'Firma i documenti all’esterno dell’app e ricarica i file .p7m nello step Documenti.'
    : 'Il provider firma l’atto, DatiAtto.xml e gli allegati selezionati.';
}

function selectedProfessionalProfile() {
  return state.professionalProfiles.find(p => p.id === state.selectedProfessionalProfileId) || null;
}

function caseData() {
  const professional = selectedProfessionalProfile();
  return {
    officeCode: state.office?.officeCode || '',
    role: $('role').value,
    register: $('register').value,
    grade: $('grade').value,
    urgent: $('urgent').checked,
    depositEvent: $('depositEvent').value,
    references: [...$('referenceList').querySelectorAll('input')].map(el => el.value.trim()).filter(Boolean),
    envelopeName: $('envelopeName').value.trim(),
    rg: $('rg').value.trim(),
    year: $('year').value.trim(),
    professionalProfileId: professional?.id || '',
    professionalFiscalCode: professional?.fiscalCode || ''
  };
}

function renderProfessionalProfileSelect() {
  const select = $('professionalProfile');
  if (!select) return;
  const previous = state.selectedProfessionalProfileId;
  select.replaceChildren();
  if (!state.professionalProfiles.length) {
    const option = new Option('Nessun profilo configurato', '');
    select.add(option);
    select.disabled = true;
    state.selectedProfessionalProfileId = '';
    $('professionalProfileMeta').textContent = 'Aggiungi un profilo da Impostazioni → Profili professionista / CTU.';
    return;
  }
  select.disabled = false;
  for (const p of state.professionalProfiles) select.add(new Option(p.label, p.id));
  const exists = state.professionalProfiles.some(p => p.id === previous);
  state.selectedProfessionalProfileId = exists ? previous : state.professionalProfiles[0].id;
  select.value = state.selectedProfessionalProfileId;
  const p = selectedProfessionalProfile();
  $('professionalProfileMeta').textContent = p ? `${p.fiscalCode}${p.address?.street ? ' · indirizzo disponibile' : ' · dati minimi XSD'}` : '';
}

async function loadProfessionalProfiles(preferId = '') {
  state.professionalProfiles = await window.ctuPct.listProfessionalProfiles();
  if (preferId && state.professionalProfiles.some(p => p.id === preferId)) state.selectedProfessionalProfileId = preferId;
  else if (!state.selectedProfessionalProfileId) {
    const saved = localStorage.getItem('ctuPct.selectedProfessionalProfileId') || '';
    state.selectedProfessionalProfileId = state.professionalProfiles.some(p => p.id === saved) ? saved : (state.professionalProfiles[0]?.id || '');
  }
  renderProfessionalProfileSelect();
  if (state.selectedProfessionalProfileId) localStorage.setItem('ctuPct.selectedProfessionalProfileId', state.selectedProfessionalProfileId);
  else localStorage.removeItem('ctuPct.selectedProfessionalProfileId');
  renderProfessionalProfilesSettings();
  renderPreflight();
}

function renderProfessionalProfilesSettings() {
  const list = $('professionalProfilesList');
  if (!list) return;
  list.replaceChildren();
  if (!state.professionalProfiles.length) {
    list.innerHTML = `<div class="profiles-empty"><strong>Nessun profilo</strong><span>Crea il primo profilo CTU. Cognome e codice fiscale sono gli unici campi obbligatori del tipo anagrafico di base.</span></div>`;
    return;
  }
  for (const p of state.professionalProfiles) {
    const card = document.createElement('div');
    card.className = `profile-card ${p.id === state.selectedProfessionalProfileId ? 'selected' : ''}`;
    card.innerHTML = `<div class="profile-avatar">${escHtml((p.surname || '?').slice(0,1).toUpperCase())}${escHtml((p.name || '').slice(0,1).toUpperCase())}</div><div class="profile-card-copy"><strong>${escHtml(p.label)}</strong><span>${p.address?.street ? `${escHtml(p.address.street)}, ${escHtml(p.address.zip)} ${escHtml(p.address.city)}` : 'Dati minimi XSD · nessun indirizzo'}</span></div><div class="profile-card-actions"><button type="button" class="ghost-btn small-btn" data-profile-edit="${escHtml(p.id)}">Modifica</button><button type="button" class="profile-delete-btn" data-profile-delete="${escHtml(p.id)}" title="Elimina profilo">${trashSvg()}</button></div>`;
    list.appendChild(card);
  }
}

function clearProfessionalProfileEditor() {
  state.editingProfessionalProfileId = '';
  $('profileId').value = ''; $('profileSurname').value = ''; $('profileName').value = ''; $('profileFiscalCode').value = '';
  $('profileStreet').value = ''; $('profileZip').value = ''; $('profileCity').value = ''; $('profileProvince').value = ''; $('profileCountry').value = '';
  $('profileEditorError').classList.add('hidden'); $('profileEditorError').textContent = '';
}

function openProfessionalProfileEditor(profile = null) {
  clearProfessionalProfileEditor();
  if (profile) {
    state.editingProfessionalProfileId = profile.id; $('profileId').value = profile.id; $('profileSurname').value = profile.surname || ''; $('profileName').value = profile.name || ''; $('profileFiscalCode').value = profile.fiscalCode || '';
    $('profileStreet').value = profile.address?.street || ''; $('profileZip').value = profile.address?.zip || ''; $('profileCity').value = profile.address?.city || ''; $('profileProvince').value = profile.address?.province || ''; $('profileCountry').value = profile.address?.country || '';
  }
  $('profileEditorTitle').textContent = profile ? 'Modifica profilo' : 'Nuovo profilo';
  $('professionalProfileEditor').classList.remove('hidden');
  setTimeout(() => $('profileSurname').focus(), 0);
}

function collectProfessionalProfileForm() {
  return {
    id: $('profileId').value || undefined,
    surname: $('profileSurname').value, name: $('profileName').value, fiscalCode: $('profileFiscalCode').value,
    address: { street: $('profileStreet').value, zip: $('profileZip').value, city: $('profileCity').value, province: $('profileProvince').value, country: $('profileCountry').value }
  };
}

async function saveProfessionalProfileFromForm() {
  const err = $('profileEditorError');
  err.classList.add('hidden');
  try {
    const payload = collectProfessionalProfileForm();
    const isNew = !payload.id;
    const previousSelection = state.selectedProfessionalProfileId;
    const saved = await window.ctuPct.saveProfessionalProfile(payload);
    const selection = isNew ? saved.id : (previousSelection || saved.id);
    state.selectedProfessionalProfileId = selection;
    localStorage.setItem('ctuPct.selectedProfessionalProfileId', selection);
    await loadProfessionalProfiles(selection);
    $('professionalProfileEditor').classList.add('hidden');
    toast(isNew ? 'Profilo CTU aggiunto.' : 'Profilo CTU aggiornato.');
  } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
}

async function deleteProfessionalProfile(id) {
  const p = state.professionalProfiles.find(x => x.id === id);
  if (!p) return;
  if (!window.confirm(`Eliminare il profilo ${p.label}?`)) return;
  await window.ctuPct.deleteProfessionalProfile(id);
  if (state.selectedProfessionalProfileId === id) state.selectedProfessionalProfileId = '';
  localStorage.removeItem('ctuPct.selectedProfessionalProfileId');
  await loadProfessionalProfiles();
  toast('Profilo eliminato.');
}

function fileKind(path) {
  const n = base(path).toLowerCase().replace(/\.p7m$/, '');
  if (n.endsWith('.pdf')) return { label: 'PDF', cls: 'pdf' };
  if (n.endsWith('.xml')) return { label: 'XML', cls: 'xml' };
  if (n.endsWith('.zip') || n.endsWith('.rar')) return { label: 'ZIP', cls: 'zip' };
  return { label: (n.split('.').pop() || 'FILE').slice(0,4).toUpperCase(), cls: '' };
}

function penSvg() {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.2 5.2 18.8 8.8M4 20l4.6-1 10.8-10.8a2.5 2.5 0 0 0-3.6-3.6L5 15.4 4 20Z"/></svg>`;
}
function trashSvg() { return `<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5"/></svg>`; }

function toast(message, type = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = message;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 220); }, 3200);
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) {
  if (id === 'licenseModal') return;
  $(id).classList.add('hidden');
  if (id === 'aboutModal' && !$('licenseModal').classList.contains('hidden')) $('licenseAbout').focus();
}

function makeSignatureButton(signature, path, signerIndex = 0) {
  if (!signature?.ok) return '';
  return `<button class="signature-btn" type="button" data-signature-path="${escHtml(path)}" data-signature-index="${signerIndex}" title="Dettagli firma">${penSvg()}</button>`;
}

function fileRow(item, { main = false, index = null } = {}) {
  const displayPath = item.signedPath || item.path;
  const kind = fileKind(displayPath);
  const signed = !!item.signedPath;
  const external = state.signing.provider === 'external';
  const row = document.createElement('div');
  row.className = 'file-row';

  const secondary = signed
    ? `Firma CAdES verificata · ${base(displayPath)}`
    : (main
      ? 'Atto principale · firma obbligatoria'
      : (item.sign ? (external ? 'Firma esterna richiesta · carica il .p7m' : `Sarà firmato con ${providerInfo().short}`) : 'Allegato non selezionato per la firma'));

  let action = '';
  if (main) {
    action = signed
      ? `<div class="file-tag signed">Firmato</div>`
      : (external
        ? `<button class="file-action-btn" type="button" data-external-sign="main">Carica .p7m</button>`
        : `<div class="file-tag required">Firma obbligatoria</div>`);
  } else if (external) {
    action = `<div class="external-file-actions"><label class="sign-toggle"><input type="checkbox" data-sign-toggle="${index}" ${item.sign || signed ? 'checked' : ''} ${signed ? 'disabled' : ''}> Firma</label>${item.sign && !signed ? `<button class="file-action-btn compact" type="button" data-external-sign="attachment" data-external-index="${index}">Carica .p7m</button>` : ''}</div>`;
  } else {
    action = `<label class="sign-toggle"><input type="checkbox" data-sign-toggle="${index}" ${item.sign || signed ? 'checked' : ''} ${signed ? 'disabled' : ''}> Firma</label>`;
  }

  row.innerHTML = `
    <div class="file-kind ${kind.cls}">${kind.label}</div>
    <div class="file-copy"><strong>${escHtml(base(item.path))}</strong><span>${escHtml(secondary)}</span></div>
    ${action}
    <div class="signature-slot">${makeSignatureButton(item.signature, item.signedPath)}</div>
    <button class="remove-btn" type="button" data-remove="${main ? 'main' : index}" title="Rimuovi">${trashSvg()}</button>
  `;
  return row;
}

function invalidateDatiAtto() {
  state.dati = { path: null, signedPath: null, signature: null };
}

function procedureComplete() {
  const d = caseData();
  return !!(state.office && d.rg && /^20\d{2}$/.test(d.year));
}

function renderOffice() {
  if (!state.office) {
    $('officeMeta').textContent = 'Nessun ufficio selezionato';
    $('officeTechnical').classList.add('hidden');
    return;
  }
  $('officeSearch').value = state.office.name;
  const place = state.office.city || state.office.district || 'PST';
  $('officeMeta').textContent = `${place} · certificato acquisito automaticamente`;
  $('officeTechnical').innerHTML = `
    <span>Codice ufficio <strong>${escHtml(state.office.officeCode)}</strong></span>
    <span>Certificato <strong>${escHtml(state.office.source || 'PST')}</strong></span>
    <span>PEC deposito <strong>${escHtml(state.office.pctPec || 'Non pubblicata nel catalogo acquisito')}</strong></span>
    <span>SHA‑256 <strong>${escHtml((state.office.certificateSha256 || '').slice(0,18))}…</strong></span>
  `;
  $('officeTechnical').classList.remove('hidden');
}

function renderFiles() {
  $('mainFileList').replaceChildren();
  if (state.main) $('mainFileList').appendChild(fileRow(state.main, { main: true }));

  $('attachmentList').replaceChildren();
  state.attachments.forEach((item, i) => $('attachmentList').appendChild(fileRow(item, { index: i })));
  $('fileCount').textContent = `${state.attachments.length} ${state.attachments.length === 1 ? 'allegato' : 'allegati'}`;

  const datiSigned = !!state.dati.signedPath;
  const external = state.signing.provider === 'external';
  $('datiName').textContent = datiSigned ? 'DatiAtto.xml.p7m' : 'DatiAtto.xml';
  $('datiStatus').textContent = datiSigned ? 'Firma CAdES verificata' : (state.dati.path ? 'Generato · in attesa della firma' : 'Generato automaticamente prima della firma');
  $('datiSignatureSlot').innerHTML = makeSignatureButton(state.dati.signature, state.dati.signedPath);
  const actionArea = $('datiActionArea');
  if (actionArea) {
    if (datiSigned) actionArea.innerHTML = '<span class="file-tag signed">Firmato</span>';
    else if (external) actionArea.innerHTML = '<div class="dati-external-actions"><button type="button" class="file-action-btn" data-dati-export>Esporta XML</button><button type="button" class="file-action-btn" data-dati-load>Carica .p7m</button></div>';
    else actionArea.innerHTML = '<span class="file-tag required">Firma obbligatoria</span>';
  }

  const selected = state.attachments.filter(a => a.sign && !a.signedPath).length;
  $('signCount').textContent = external
    ? `${(state.main?.signedPath ? 0 : 1) + (state.dati.signedPath ? 0 : 1) + selected} file da caricare firmati`
    : `2 obbligatori${selected ? ` + ${selected} allegat${selected === 1 ? 'o' : 'i'}` : ''}`;
}

function currentSignerConsistency() {
  return window.ctuSignerConsistency.evaluateDocuments(selectedProfessionalProfile()?.fiscalCode, [
    { label: 'Atto principale', signatures: state.main?.signature?.signatures },
    { label: 'DatiAtto.xml', signatures: state.dati.signature?.signatures }
  ]);
}

function renderPreflight() {
  const selectedAttachments = state.attachments.filter(a => a.sign);
  const signedSelected = selectedAttachments.every(a => !!a.signedPath);
  const checks = [
    ['Ufficio e certificato disponibili', !!state.office?.certificatePath],
    ['Procedimento compilato', procedureComplete()],
    ['Atto principale firmato', !!state.main?.signedPath],
    ['DatiAtto.xml firmato', !!state.dati.signedPath]
  ];
  checks.push(['Schemi XSD caricati', !!state.schema.loaded]);
  if (selectedAttachments.length) checks.push(['Allegati selezionati firmati', signedSelected]);
  $('preflight').innerHTML = checks.map(([label, ok]) => `<div class="preflight-item ${ok ? 'ok' : ''}"><i>${ok ? '✓' : '·'}</i><span>${escHtml(label)}</span></div>`).join('');
  const coherence = currentSignerConsistency();
  const signed = !!state.main?.signedPath && !!state.dati.signedPath;
  const coherent = coherence.status === 'match';
  const mismatch = coherence.status === 'mismatch';
  const message = coherent ? 'C.F. del profilo presente nelle firme di entrambi i documenti.'
    : mismatch ? 'Il C.F. del profilo non compare tra i firmatari di uno o entrambi i documenti.'
    : !selectedProfessionalProfile() ? 'Seleziona il profilo del CTU.'
    : signed ? 'C.F. non leggibile in una firma. Verifica manualmente il firmatario prima del deposito.'
    : 'Carica l’atto principale e DatiAtto.xml firmati.';
  $('preflight').insertAdjacentHTML('beforeend', `<div id="signerConsistency" role="status" aria-live="polite" class="preflight-item signer-consistency ${coherent ? 'ok' : mismatch ? 'error' : signed ? 'warning' : ''}"><i>${coherent ? '✓' : mismatch ? '✕' : signed ? '!' : '·'}</i><span>Coerenza firmatario<small>${escHtml(message)}</small></span></div>`);
  const ready = checks.every(c => c[1]) && !mismatch;
  $('build').disabled = !ready;
  $('readiness').className = `readiness ${ready ? 'ready' : 'pending'}`;
  $('readiness').innerHTML = `<span></span>${ready ? 'Pronta' : 'Non pronta'}`;
}

function render() {
  renderProfessionalProfileSelect();
  renderOffice();
  renderFiles();
  renderPreflight();
  renderDelivery();
}

function renderDelivery() {
  const d = caseData();
  const label = $('depositEvent').selectedOptions[0]?.textContent || 'Deposito CTU';
  $('depositHeading').textContent = 'Crea nuova busta';
  $('deliveryPec').value = state.office?.pctPec || '';
  $('deliveryPec').placeholder = state.office ? 'PEC non disponibile nel catalogo acquisito' : 'Seleziona un tribunale';
  $('copyDeliveryPec').disabled = !state.office?.pctPec;
  const description = d.envelopeName || label;
  $('deliverySubject').value = `DEPOSITO ${description.replace(/[\r\n\t]/g, ' ')}${d.rg ? ` - RG ${d.rg}/${d.year}` : ''}`;
}
function updateRolesForRegister() {
  const roles = $('register').value === 'LAV' ? [['Lavoro', 'Lavoro']]
    : $('register').value === 'VG' ? [['VolontariaGiurisdizione', 'Volontaria giurisdizione']]
    : [['Contenzioso', 'Generale degli affari civili contenziosi'], ['Speciale', 'Procedimenti speciali sommari'], ['Agraria', 'Controversie agrarie']];
  const previous = $('role').value;
  $('role').replaceChildren(...roles.map(([value, label]) => new Option(label, value)));
  if (roles.some(([value]) => value === previous)) $('role').value = previous;
}
function addReference() {
  const row = document.createElement('div'); row.className = 'reference-row';
  const input = document.createElement('input'); input.type = 'text'; input.placeholder = 'Riferimento'; input.setAttribute('aria-label', 'Riferimento facoltativo');
  const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-btn'; remove.title = 'Rimuovi riferimento'; remove.setAttribute('aria-label', 'Rimuovi riferimento'); remove.innerHTML = trashSvg();
  input.addEventListener('input', () => { invalidateDatiAtto(); render(); });
  remove.onclick = () => { row.remove(); invalidateDatiAtto(); render(); };
  row.append(input, remove); $('referenceList').append(row); input.focus();
}
function renderSchemaStatus() {
  const s = state.schema;
  $('schemaStatus').textContent = s.loaded ? 'Caricati' : 'Non caricati';
  $('schemaStatus').className = `connection-status ${s.loaded ? 'ok' : ''}`;
  $('schemaFeedback').textContent = s.loaded
    ? `${s.sourceName} · ${s.bundled ? 'incluso nell’app' : 'importato manualmente'}.`
    : s.message || 'XSD ministeriali non caricati.';
  $('schemaDetails').textContent = s.loaded ? `${s.files?.length || 0} schemi collegati · SHA-256 ${s.bundleSha256} · ${s.origin}` : '';
  $('importSchemas').disabled = state.schemaOperation;
  $('importSchemas').textContent = state.schemaOperation ? 'Importazione e controllo…' : 'Importa da file…';
}
async function importSchemas() {
  if (state.schemaOperation) return;
  const button = $('importSchemas');
  state.schemaOperation = true;
  button.disabled = true; button.textContent = 'Importazione e controllo…';
  $('schemaFeedback').textContent = 'Lettura degli schemi e verifica degli import in corso…';
  try {
    const result = await window.ctuPct.importSchemas();
    if (!result.canceled) {
      const changed = state.schema.bundleSha256 !== result.bundleSha256;
      state.schema = result;
      if (changed) invalidateDatiAtto();
      state.profile = await window.ctuPct.getProfile(); render();
      toast(changed ? 'Schemi caricati. Rigenera DatiAtto.xml prima di firmarlo.' : 'Gli stessi schemi sono già caricati.');
    }
    renderSchemaStatus();
  } catch (e) { $('schemaFeedback').textContent = cleanRemoteError(e); toast(cleanRemoteError(e), 'error'); }
  finally { state.schemaOperation = false; button.disabled = false; button.textContent = 'Importa da file…'; }
}

function applyDebugMode() {
  const enabled = !!state.settings?.debugMode;
  document.body.classList.toggle('debug-mode', enabled);
  $('debugMode').checked = enabled;
}
async function changeDebugMode() {
  const checkbox = $('debugMode'), previous = !!state.settings?.debugMode;
  checkbox.disabled = true;
  try {
    const result = await window.ctuPct.setDebugMode(checkbox.checked);
    state.settings.debugMode = result.debugMode; applyDebugMode();
  } catch (e) { checkbox.checked = previous; toast(cleanRemoteError(e), 'error'); }
  finally { checkbox.disabled = false; }
}
function showStartupFeedback(message, status = 'pending', details = '') {
  const el = $('startupFeedback');
  el.className = `startup-feedback ${status}`;
  el.setAttribute('aria-busy', String(status === 'pending'));
  $('startupMessage').innerHTML = `${status === 'pending' ? '<span class="diagnostic-spinner" aria-hidden="true"></span>' : ''}<span>${escHtml(message)}</span>`;
  $('startupDetails').textContent = details;
  $('retryStartup').classList.toggle('hidden', !['warning', 'error'].includes(status));
}
async function refreshStartupData() {
  if (state.startupRefreshing || state.schemaOperation) return;
  state.startupRefreshing = true; renderSchemaStatus();
  showStartupFeedback(state.startup?.firstRun
    ? 'Primo avvio: recupero dell’elenco tribunali… Gli schemi CTU sono inclusi nell’app.'
    : 'Controllo degli aggiornamenti dell’elenco tribunali… La cache e gli schemi CTU restano disponibili.');
  try {
    const result = await window.ctuPct.refreshStartupData();
    const changed = state.schema.bundleSha256 !== result.schema.bundleSha256;
    state.startup = result; state.schema = result.schema;
    if (changed) invalidateDatiAtto();
    state.profile = await window.ctuPct.getProfile();
    await loadOffices($('officeSearch').value);
    $('officeMenu').classList.add('hidden');
    const officeCount = result.catalog.total || result.catalog.items.length;
    const catalog = result.catalog.loaded ? `${officeCount} ${officeCount === 1 ? 'tribunale disponibile' : 'tribunali disponibili'}` : 'elenco tribunali non disponibile';
    const schema = result.schema.loaded ? 'schemi CTU disponibili' : 'schemi CTU non disponibili: puoi importarli dalle Impostazioni';
    const prefix = result.ok ? (result.updates.catalog.changed || result.updates.schema.changed ? 'Dati aggiornati' : 'Cache locale confermata')
      : 'Recupero PST non completato; uso dei dati disponibili';
    const details = [result.updates.catalog.message, result.updates.schema.message].filter(Boolean).join('\n');
    showStartupFeedback(`${prefix}: ${catalog}; ${schema}.`, result.ok ? 'ok' : result.usable ? 'warning' : 'error', details);
  } catch (e) {
    showStartupFeedback('Controllo dell’elenco tribunali non riuscito. I dati già salvati restano disponibili; puoi riprovare.', 'warning', cleanRemoteError(e));
  } finally { state.startupRefreshing = false; renderSchemaStatus(); render(); }
}

async function loadOffices(query = '', force = false, { throwOnError = false } = {}) {
  let r;
  try {
    r = await window.ctuPct.listOffices(query, force);
  } catch (e) {
    state.offices = [];
    $('officeSource').textContent = 'PST non disponibile';
    const menu = $('officeMenu');
    menu.innerHTML = `<div class="office-option error-option"><strong>Catalogo non disponibile</strong><small>${escHtml(friendlyPstError(e))}</small></div>`;
    menu.classList.remove('hidden');
    if (throwOnError) throw e;
    return;
  }
  state.offices = [...(r.items || [])].sort((a, b) => String(a.name || '').trim().localeCompare(String(b.name || '').trim(), 'it', { sensitivity: 'base', numeric: true }));
  $('officeSource').textContent = r.source || 'PST automatico';
  if (r.warnings?.length && force) toast(r.warnings.join(' · '), 'info');
  const menu = $('officeMenu');
  menu.replaceChildren();
  if (!state.offices.length) {
    menu.innerHTML = `<div class="office-option"><small>Nessun ufficio trovato</small></div>`;
  } else {
    for (const office of state.offices) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'office-option';
      b.innerHTML = `<strong>${escHtml(office.name)}</strong><small>${escHtml(office.kind)}</small>`;
      b.onclick = async () => {
        try {
          const previousCode = state.office?.officeCode;
          state.office = await window.ctuPct.resolveOffice(office);
          if (state.office.warnings?.length) toast(state.office.warnings.join(' · '), 'info');
          if (previousCode !== state.office.officeCode) invalidateDatiAtto();
          menu.classList.add('hidden');
          render();
        } catch (e) { toast(e.message, 'error'); }
      };
      menu.appendChild(b);
    }
  }
  menu.classList.remove('hidden');
  return r;
}

async function inspectSignature(path, requirePdf = false) {
  const r = await window.ctuPct.inspectSignature(path, requirePdf);
  if (!r.ok) throw new Error(r.message || 'Firma non valida.');
  return r;
}

function matchesDocument(item, filePath) {
  const name = base(filePath).replace(/\.p7m$/i, '');
  return [item?.path, item?.signedPath].some(p => p && (p === filePath || base(p).replace(/\.p7m$/i, '') === name));
}

async function addMain(paths) {
  const p = paths?.[0]; if (!p) return;
  try {
    if (state.attachments.some(a => matchesDocument(a, p))) {
      throw new Error('Questo documento è già tra gli allegati. Rimuovilo prima di sceglierlo come atto principale.');
    }
    if (isP7m(p)) {
      const sig = await inspectSignature(p, true);
      state.main = { path: p, signedPath: p, signature: sig };
    } else if (isPdf(p)) {
      state.main = { path: p, signedPath: null, signature: null };
    } else {
      throw new Error('L’atto principale deve essere PDF oppure PDF.p7m.');
    }
    render();
  } catch (e) { toast(e.message, 'error'); }
}

async function addAttachments(paths) {
  for (const p of paths || []) {
    if (matchesDocument(state.main, p)) {
      toast(`${base(p)}: non puoi riallegare l’atto principale o un file con lo stesso nome.`, 'error');
      continue;
    }
    if (state.attachments.some(a => a.path === p)) continue;
    try {
      if (isP7m(p)) {
        const sig = await inspectSignature(p, false);
        state.attachments.push({ path: p, signedPath: p, signature: sig, sign: true });
      } else {
        state.attachments.push({ path: p, signedPath: null, signature: null, sign: false });
      }
    } catch (e) { toast(`${base(p)}: ${e.message}`, 'error'); }
  }
  render();
}

function bindDrop(id, fn, multiple) {
  const el = $(id);
  el.addEventListener('click', async () => fn(await window.ctuPct.pickFiles({ multiple })));
  for (const evt of ['dragenter','dragover']) el.addEventListener(evt, e => { e.preventDefault(); el.classList.add('drag'); });
  for (const evt of ['dragleave','drop']) el.addEventListener(evt, e => { e.preventDefault(); el.classList.remove('drag'); });
  el.addEventListener('drop', e => fn([...e.dataTransfer.files].map(f => window.ctuPct.filePath(f))));
}

async function ensureDatiAtto() {
  if (!procedureComplete()) throw new Error('Completa ufficio, RG e anno prima di firmare.');
  const r = await window.ctuPct.generateTempXml(caseData());
  state.dati.path = r.path;
  state.dati.signedPath = null;
  state.dati.signature = null;
  render();
  return r.path;
}

async function exportDatiAtto() {
  try {
    const xmlPath = state.dati.path || await ensureDatiAtto();
    const saved = await window.ctuPct.saveLocalCopy(xmlPath, 'DatiAtto.xml');
    if (saved?.path) toast(`DatiAtto.xml esportato: ${saved.path}`);
  } catch (e) { toast(e.message, 'error'); }
}

async function verifyExternalSignedFile(signedPath, originalPath, requirePdf = false) {
  const report = await window.ctuPct.readCades(signedPath);
  if (!report.ok) throw new Error(report.message || 'Firma CAdES non valida.');
  if (requirePdf && report.contentType?.kind !== 'pdf') throw new Error('Il file firmato non contiene un PDF.');
  const same = await window.ctuPct.compareFiles(originalPath, report.extractedPath);
  if (!same?.equal) throw new Error('Il contenuto del .p7m non coincide con il documento originale associato.');
  return { ok: true, extractedSize: report.extractedSize, details: report.signatures?.[0] || report.details || {}, signatures: report.signatures || [] };
}

async function loadExternalDatiSignature() {
  try {
    const xmlPath = state.dati.path || await ensureDatiAtto();
    const picked = await window.ctuPct.pickFiles({ multiple: false, filters: [{ name: 'Firma CAdES', extensions: ['p7m'] }] });
    const signedPath = picked?.[0];
    if (!signedPath) return;
    const sig = await verifyExternalSignedFile(signedPath, xmlPath, false);
    state.dati.signedPath = signedPath;
    state.dati.signature = sig;
    render();
    toast('DatiAtto.xml.p7m verificato e associato.');
  } catch (e) { toast(e.message, 'error'); }
}

async function loadExternalSignature(target, index = null) {
  try {
    const item = target === 'main' ? state.main : state.attachments[Number(index)];
    if (!item?.path) throw new Error('Documento originale non disponibile.');
    const picked = await window.ctuPct.pickFiles({ multiple: false, filters: [{ name: 'Firma CAdES', extensions: ['p7m'] }] });
    const signedPath = picked?.[0];
    if (!signedPath) return;
    if (target === 'main' && state.attachments.some(a => matchesDocument(a, signedPath))) {
      throw new Error('Il documento firmato è già tra gli allegati. Rimuovilo prima di associarlo all’atto principale.');
    }
    if (target !== 'main' && matchesDocument(state.main, signedPath)) {
      throw new Error('Non puoi associare agli allegati il documento firmato dell’atto principale.');
    }
    const sig = await verifyExternalSignedFile(signedPath, item.path, target === 'main');
    item.signedPath = signedPath;
    item.signature = sig;
    if (target !== 'main') item.sign = true;
    render();
    toast(`${base(signedPath)} verificato e associato.`);
  } catch (e) { toast(e.message, 'error'); }
}

function signQueue() {
  const q = [];
  if (!state.dati.signedPath && state.dati.path) q.push({ id: 'dati', label: 'DatiAtto.xml', path: state.dati.path, requirePdf: false });
  if (state.main && !state.main.signedPath) q.push({ id: 'main', label: base(state.main.path), path: state.main.path, requirePdf: true });
  state.attachments.forEach((a, i) => { if (a.sign && !a.signedPath) q.push({ id: `att-${i}`, label: base(a.path), path: a.path, requirePdf: false, index: i }); });
  return q;
}

function renderLoginStep(message = '') {
  const provider = state.signing.provider;
  const info = providerInfo();
  renderProvider();
  if (provider === 'infocert') {
    const c = state.signing.credentials.infocert;
    $('signModalBody').innerHTML = `
      <div class="modal-body">
        <p class="modal-copy">Inserisci lo User ID della tua firma remota InfoCert e il PIN di firma. L’app richiederà a InfoCert il certificato attivo e il metodo OTP disponibile.</p>
        ${message ? `<div class="modal-error">${escHtml(message)}</div>` : ''}
        <div class="modal-grid">
          <label class="modal-field"><span>User ID / Signer ID</span><input id="providerUser" autocomplete="username" placeholder="User ID InfoCert" value="${escHtml(c.signerId || '')}" /></label>
          <label class="modal-field"><span>PIN di firma</span><input id="providerPassword" type="password" inputmode="numeric" autocomplete="off" placeholder="••••••••" /></label>
        </div>
        <div class="modal-actions"><button class="ghost-btn" data-close="signModal">Annulla</button><button class="modal-primary" id="providerLogin">Continua</button></div>
      </div>`;
  } else if (provider === 'namirial') {
    const c = state.signing.credentials.namirial;
    $('signModalBody').innerHTML = `
      <div class="modal-body">
        <p class="modal-copy">Inserisci l’username del dispositivo di firma remoto Namirial (es. RHI…) e il relativo PIN/password. L’app rileverà i metodi OTP associati.</p>
        ${message ? `<div class="modal-error">${escHtml(message)}</div>` : ''}
        <div class="modal-grid">
          <label class="modal-field"><span>Username dispositivo</span><input id="providerUser" autocomplete="username" placeholder="RHI…" value="${escHtml(c.username || '')}" /></label>
          <label class="modal-field"><span>PIN / Password</span><input id="providerPassword" type="password" autocomplete="off" placeholder="••••••••" /></label>
        </div>
        <div class="modal-actions"><button class="ghost-btn" data-close="signModal">Annulla</button><button class="modal-primary" id="providerLogin">Continua</button></div>
      </div>`;
  } else {
    const c = state.signing.credentials.aruba;
    $('signModalBody').innerHTML = `
      <div class="modal-body">
        <p class="modal-copy">Accedi con le credenziali della tua Firma Remota Aruba. L’app verifica prima la raggiungibilità dell’endpoint ARSS configurato.</p>
        ${message ? `<div class="modal-error">${escHtml(message)}</div>` : ''}
        <div class="modal-grid">
          <label class="modal-field"><span>Username</span><input id="providerUser" autocomplete="username" placeholder="username Aruba" value="${escHtml(c.username || '')}" /></label>
          <label class="modal-field"><span>Password</span><input id="providerPassword" type="password" autocomplete="current-password" placeholder="••••••••••" /></label>
        </div>
        <div class="modal-actions"><button class="ghost-btn" data-close="signModal">Annulla</button><button class="modal-primary" id="providerLogin">Continua</button></div>
      </div>`;
  }
  bindModalCloseButtons();
  $('providerLogin').onclick = async () => {
    const username = $('providerUser').value.trim();
    const secret = $('providerPassword').value;
    if (!username || !secret) return renderLoginStep(provider === 'infocert' ? 'Inserisci User ID e PIN.' : 'Inserisci username e PIN/password.');
    const btn = $('providerLogin'); btn.disabled = true; btn.textContent = `Connessione ${info.short}…`;
    try {
      const health = await window.ctuPct.signerHealth(provider);
      if (!health.ok) return renderLoginStep(health.message || `${info.short} non raggiungibile.`);
      if (provider === 'aruba') {
        state.signing.credentials.aruba = { username, password: secret };
        renderOtpStep();
      } else if (provider === 'infocert') {
        state.signing.credentials.infocert.signerId = username;
        state.signing.credentials.infocert.pin = secret;
        const prep = await window.ctuPct.signerPrepare('infocert', { signerId: username, authType: state.settings?.infocert?.preferredAuthType || '' });
        state.signing.credentials.infocert.certificateId = prep.certificateId;
        state.signing.credentials.infocert.authType = prep.authType;
        const challenge = await window.ctuPct.signerChallenge('infocert', { signerId: username, authType: prep.authType });
        state.signing.credentials.infocert.transactionId = challenge.transactionId || '';
        renderOtpStep('', { methodLabel: prep.authType || 'OTP', challengeStarted: true });
      } else {
        state.signing.credentials.namirial.username = username;
        state.signing.credentials.namirial.password = secret;
        const methods = await window.ctuPct.signerListOtps('namirial', { username });
        state.signing.credentials.namirial.otpMethods = Array.isArray(methods) ? methods : [];
        const preferred = state.signing.credentials.namirial.otpMethods.find(x => /sms/i.test(String(x.type || x.description || ''))) || state.signing.credentials.namirial.otpMethods[0] || {};
        state.signing.credentials.namirial.idOtp = Number(preferred.idOtp ?? preferred.id ?? preferred.otpId ?? -1);
        renderOtpStep('', { methodLabel: preferred.type || preferred.description || 'OTP', sms: /sms/i.test(String(preferred.type || preferred.description || '')) });
      }
    } catch (e) { renderLoginStep(e.message); }
  };
}

function renderOtpStep(message = '', opts = {}) {
  const provider = state.signing.provider;
  const info = providerInfo();
  const help = provider === 'infocert'
    ? `Inserisci l’OTP generato o ricevuto per la challenge InfoCert${opts.methodLabel ? ` (${opts.methodLabel})` : ''}.`
    : provider === 'namirial'
      ? `Inserisci l’OTP del dispositivo Namirial${opts.methodLabel ? ` · ${opts.methodLabel}` : ''}. La sessione temporanea verrà usata per firmare tutti i documenti selezionati.`
      : 'Inserisci il codice OTP associato alla tua firma remota. Il codice verrà inviato ad Aruba solo quando avvii la firma.';
  $('signModalBody').innerHTML = `
    <div class="modal-body">
      <p class="modal-copy">${escHtml(help)}</p>
      ${message ? `<div class="modal-error">${escHtml(message)}</div>` : ''}
      <label class="modal-field"><span>Codice OTP</span><div class="otp-wrap"><input id="providerOtp" inputmode="numeric" maxlength="16" placeholder="000000" /></div></label>
      ${provider === 'namirial' && opts.sms ? `<div class="otp-helper"><button class="ghost-btn" id="sendProviderOtp" type="button">Invia nuovo OTP via SMS</button></div>` : ''}
      <div class="modal-actions"><button class="ghost-btn" id="otpBack">Indietro</button><button class="modal-primary" id="providerAuthorize">Autorizza e firma</button></div>
    </div>`;
  $('otpBack').onclick = () => renderLoginStep();
  if ($('sendProviderOtp')) $('sendProviderOtp').onclick = async () => {
    const btn = $('sendProviderOtp'); btn.disabled = true; btn.textContent = 'Invio…';
    try {
      await window.ctuPct.signerSendOtp('namirial', { username: state.signing.credentials.namirial.username, idOtp: state.signing.credentials.namirial.idOtp });
      toast('OTP richiesto a Namirial.'); btn.textContent = 'OTP inviato';
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; btn.textContent = 'Invia nuovo OTP via SMS'; }
  };
  $('providerAuthorize').onclick = async () => {
    const otp = $('providerOtp').value.trim();
    if (!otp) return renderOtpStep('Inserisci il codice OTP.', opts);
    await executeSigning(otp);
  };
}

function progressHtml(queue, current = -1, done = 0, phase = 'Firma documenti in corso') {
  return `<div class="modal-body">
    <div class="progress-ring"></div>
    <div class="progress-title">${escHtml(phase)}</div>
    <div class="progress-sub">${done} di ${queue.length} documenti verificati</div>
    <div class="sign-progress">${queue.map((q,i) => `<div class="sign-progress-row ${i < done ? 'done' : ''}"><span class="mark">${i < done ? '✓' : (i === current ? '•' : '')}</span><span>${escHtml(q.label)}</span></div>`).join('')}</div>
  </div>`;
}

async function executeSigning(otp) {
  const queue = signQueue();
  const provider = state.signing.provider;
  const info = providerInfo();
  if (!queue.length) return renderSignSuccess(0);
  let done = 0;
  try {
    state.signing.sessionDir = await window.ctuPct.createSigningSession(provider);
    $('signModalBody').innerHTML = progressHtml(queue, 0, 0, `Invio sicuro a ${info.short}`);
    let payload = { files: queue.map(q => q.path), outputDir: state.signing.sessionDir };
    if (provider === 'aruba') {
      const c = state.signing.credentials.aruba;
      payload = { ...payload, username: c.username, password: c.password, otp };
    } else if (provider === 'infocert') {
      const c = state.signing.credentials.infocert;
      payload = { ...payload, signerId: c.signerId, pin: c.pin, otp, authType: c.authType, certificateId: c.certificateId, transactionId: c.transactionId };
    } else {
      const c = state.signing.credentials.namirial;
      payload = { ...payload, username: c.username, password: c.password, otp, idOtp: c.idOtp };
    }
    const signed = await window.ctuPct.signerSignBatch(provider, payload);
    clearSigningSecrets(provider);
    for (let i = 0; i < queue.length; i++) {
      $('signModalBody').innerHTML = progressHtml(queue, i, done, 'Verifica firme CAdES');
      const q = queue[i];
      const result = signed[i];
      if (!result?.outputPath) throw new Error(`Firma ${info.short} mancante per ${q.label}.`);
      const sig = await inspectSignature(result.outputPath, q.requirePdf);
      if (q.id === 'dati') state.dati = { ...state.dati, signedPath: result.outputPath, signature: sig };
      else if (q.id === 'main') state.main = { ...state.main, signedPath: result.outputPath, signature: sig };
      else state.attachments[q.index] = { ...state.attachments[q.index], signedPath: result.outputPath, signature: sig };
      done++;
      render();
    }
    renderSignSuccess(done);
  } catch (e) {
    clearSigningSecrets(provider);
    renderSignError(e.message, queue, done);
  }
}

function clearSigningSecrets(provider) {
  if (provider === 'aruba') state.signing.credentials.aruba.password = '';
  if (provider === 'infocert') state.signing.credentials.infocert.pin = '';
  if (provider === 'namirial') state.signing.credentials.namirial.password = '';
}

function renderSignSuccess(count) {
  $('signModalBody').innerHTML = `<div class="modal-body">
    <div class="success-mark"><svg viewBox="0 0 24 24"><path d="m6 12 4 4 8-9"/></svg></div>
    <div class="success-title">Firma completata</div>
    <div class="success-copy">${count ? `${count} documenti firmati con ${escHtml(providerInfo().short)} e verificati.` : 'I documenti risultano già firmati.'}</div>
    <div class="modal-actions"><button class="modal-primary" id="signDone">Chiudi</button></div>
  </div>`;
  $('signDone').onclick = () => closeModal('signModal');
}

function renderSignError(message, queue, done) {
  $('signModalBody').innerHTML = `<div class="modal-body">
    <div class="modal-error"><strong>Firma non completata</strong><br>${escHtml(message)}</div>
    <div class="sign-progress">${queue.map((q,i)=>`<div class="sign-progress-row ${i<done?'done':''}"><span class="mark">${i<done?'✓':'·'}</span><span>${escHtml(q.label)}</span></div>`).join('')}</div>
    <div class="modal-actions"><button class="ghost-btn" data-close="signModal">Chiudi</button><button class="modal-primary" id="retrySign">Riprova</button></div>
  </div>`;
  bindModalCloseButtons();
  $('retrySign').onclick = () => renderLoginStep();
}

function renderSignatureDetailsModal(d = {}, path = '', extra = {}) {
  const signTime = d.signingTime || extra.signingTime || '—';
  const fiscalCode = d.fiscalCode || '—';
  const digest = d.digestAlgorithm || extra.digestAlgorithm || '—';
  const sigAlg = d.signatureAlgorithm || extra.signatureAlgorithm || '—';
  $('signatureDetailsBody').innerHTML = `<div class="signature-details">
    <div class="detail-hero"><div class="pen-hero">${penSvg()}</div><div><strong>${escHtml(d.subjectCN || d.subject || 'Firmatario')}</strong><span>${escHtml(base(path))}</span></div></div>
    <div class="detail-grid">
      <div class="detail-item"><span>Formato</span><strong>CAdES · PKCS#7</strong></div>
      <div class="detail-item"><span>Integrità</span><strong class="good">✓ Valida</strong></div>
      <div class="detail-item"><span>Firmatario</span><strong>${escHtml(d.subjectCN || d.subject || '—')}</strong></div>
      <div class="detail-item"><span>Codice fiscale</span><strong>${escHtml(fiscalCode)}</strong></div>
      <div class="detail-item"><span>Certificatore / Issuer</span><strong>${escHtml(d.issuerCN || d.issuer || '—')}</strong></div>
      <div class="detail-item"><span>Data firma</span><strong>${escHtml(signTime)}</strong></div>
      <div class="detail-item"><span>Digest</span><strong>${escHtml(digest)}</strong></div>
      <div class="detail-item"><span>Algoritmo firma</span><strong>${escHtml(sigAlg)}</strong></div>
      <div class="detail-item"><span>Seriale certificato</span><strong>${escHtml(d.serial || '—')}</strong></div>
      <div class="detail-item"><span>Validità certificato</span><strong>${escHtml(d.notBefore || '—')}<br>${escHtml(d.notAfter || '')}</strong></div>
      <div class="detail-item"><span>Impronta SHA‑256</span><strong>${escHtml(d.fingerprint || '—')}</strong></div>
      <div class="detail-item"><span>Dimensione contenuto</span><strong>${extra.extractedSize ? formatBytes(extra.extractedSize) : '—'}</strong></div>
    </div>
  </div>`;
  openModal('signatureDetailsModal');
}

async function openSignatureDetails(path, signerIndex = 0) {
  try {
    if (state.reader.report && state.reader.sourcePath === path && state.reader.report.signatures?.[signerIndex]) {
      return renderSignatureDetailsModal(state.reader.report.signatures[signerIndex], path, state.reader.report);
    }
    const sig = await window.ctuPct.inspectSignature(path, false);
    if (!sig.ok) throw new Error(sig.message);
    renderSignatureDetailsModal(sig.details || {}, path, sig);
  } catch (e) { toast(e.message, 'error'); }
}

function switchWorkspace(id) {
  for (const view of document.querySelectorAll('.workspace-view')) view.classList.toggle('hidden', view.id !== id);
  for (const btn of document.querySelectorAll('.workspace-nav')) btn.classList.toggle('active', btn.dataset.workspace === id);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function readerEmptyPreview(message = 'Anteprima non disponibile per questo formato.') {
  return `<div class="reader-preview-empty"><svg viewBox="0 0 24 24"><path d="M5 4h10l4 4v12H5z"/><path d="M15 4v5h5"/></svg><strong>${escHtml(message)}</strong><span>Puoi comunque aprire o estrarre il file originale.</span></div>`;
}

async function renderReaderPreview(report) {
  const preview = $('readerPreview');
  preview.innerHTML = `<div class="reader-loading">Preparazione anteprima…</div>`;
  try {
    const r = await window.ctuPct.previewExtracted(report.extractedPath);
    if (!r.ok) {
      preview.innerHTML = readerEmptyPreview(r.tooLarge ? 'File troppo grande per l’anteprima integrata.' : 'Anteprima non disponibile.');
      return;
    }
    const mime = report.contentType?.mime || 'application/octet-stream';
    const dataUrl = `data:${mime};base64,${r.data}`;
    if (report.contentType?.kind === 'pdf') {
      preview.innerHTML = `<iframe title="Anteprima PDF" src="${dataUrl}#toolbar=0&navpanes=0"></iframe>`;
    } else if (report.contentType?.kind === 'image') {
      preview.innerHTML = `<img alt="Anteprima del contenuto firmato" src="${dataUrl}">`;
    } else if (report.contentType?.kind === 'text') {
      const bytes = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      preview.innerHTML = `<pre>${escHtml(text.slice(0, 250000))}</pre>`;
    } else {
      preview.innerHTML = readerEmptyPreview();
    }
  } catch (e) {
    preview.innerHTML = readerEmptyPreview('Impossibile generare l’anteprima.');
  }
}

function renderReaderSignatures(report) {
  const box = $('readerSignatures');
  box.replaceChildren();
  const signatures = report.signatures || [];
  if (!signatures.length) {
    box.innerHTML = `<div class="profiles-empty"><strong>Nessun certificato firmatario leggibile</strong><span>L’integrità CAdES è stata verificata, ma i dettagli del firmatario non sono stati estratti.</span></div>`;
    return;
  }
  signatures.forEach((sig, index) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'reader-signature-card';
    b.dataset.readerSignature = String(index);
    const subtitle = [sig.fiscalCode, sig.signingTime].filter(Boolean).join(' · ') || (sig.issuerCN || 'Certificato CAdES');
    b.innerHTML = `<span class="reader-signature-pen">${penSvg()}</span><span class="reader-signature-copy"><strong>${escHtml(sig.subjectCN || sig.subject || `Firma ${index + 1}`)}</strong><span>${escHtml(subtitle)}</span></span><span class="reader-signature-state">✓ integra</span>`;
    box.appendChild(b);
  });
}

async function openCadesReader(paths) {
  const p = paths?.[0];
  if (!p) return;
  if (!isP7m(p)) return toast('Seleziona un file con estensione .p7m.', 'error');
  switchWorkspace('readerWorkspace');
  $('readerEmptyState').classList.add('hidden');
  $('readerResult').classList.remove('hidden');
  $('readerPreview').innerHTML = `<div class="reader-loading">Verifica CAdES in corso…</div>`;
  $('readerFileName').textContent = base(p);
  $('readerOriginalName').textContent = 'Verifica del contenuto firmato…';
  try {
    const report = await window.ctuPct.readCades(p);
    if (!report.ok) throw new Error(report.message || 'Firma CAdES non valida.');
    state.reader = { sourcePath: p, report };
    $('readerFileName').textContent = report.fileName;
    $('readerOriginalName').textContent = `Contiene: ${report.originalName}`;
    $('readerContentTitle').textContent = report.originalName;
    $('readerContentSize').textContent = formatBytes(report.extractedSize);
    $('readerSignatureCount').textContent = `${report.signatureCount || 1} ${(report.signatureCount || 1) === 1 ? 'firma verificata' : 'firme verificate'}`;
    $('readerMetaOriginal').textContent = report.originalName;
    $('readerMetaHash').textContent = report.contentSha256 || '—';
    $('readerMetaSize').textContent = formatBytes(report.extractedSize);
    $('readerMetaRevocation').textContent = report.pctCompatibility?.checked
      ? (report.pctCompatibility.revocationFree ? 'Assenti' : report.pctCompatibility.message)
      : 'Controllo non disponibile';
    $('readerUseMain').disabled = report.contentType?.kind !== 'pdf';
    $('readerUseMain').title = report.contentType?.kind === 'pdf' ? 'Usa il .p7m firmato come atto principale' : 'L’atto principale deve contenere un PDF';
    renderReaderSignatures(report);
    await renderReaderPreview(report);
  } catch (e) {
    state.reader = { sourcePath: null, report: null };
    $('readerResult').classList.add('hidden');
    $('readerEmptyState').classList.remove('hidden');
    toast(e.message, 'error');
  }
}

async function readerExtractOriginal() {
  const r = state.reader.report;
  if (!r) return;
  const saved = await window.ctuPct.saveLocalCopy(r.extractedPath, r.originalName);
  if (saved?.path) toast(`Originale estratto: ${saved.path}`);
}

async function readerCopyWithoutRevocation() {
  const source = state.reader.sourcePath;
  if (!source) return;
  const button = $('readerCopyWithoutRevocation');
  button.disabled = true;
  button.textContent = 'Preparazione copia…';
  try {
    const result = await window.ctuPct.copyWithoutRevocation(source);
    if (!result?.canceled) toast(`Copia salvata e firma verificata: ${result.path}`);
  } catch (e) { toast(cleanRemoteError(e), 'error'); }
  finally { button.disabled = false; button.textContent = 'Copia senza OCSP / CRL…'; }
}

async function readerOpenOriginal() {
  const r = state.reader.report;
  if (!r) return;
  try { await window.ctuPct.openLocalFile(r.extractedPath); } catch (e) { toast(e.message, 'error'); }
}

function readerUseAsMain() {
  const r = state.reader.report;
  if (!r || r.contentType?.kind !== 'pdf') return;
  if (state.attachments.some(a => matchesDocument(a, state.reader.sourcePath))) {
    toast('Questo documento è già tra gli allegati. Rimuovilo prima di sceglierlo come atto principale.', 'error');
    return;
  }
  state.main = { path: state.reader.sourcePath, signedPath: state.reader.sourcePath, signature: { ok: true, extractedSize: r.extractedSize, details: r.signatures?.[0] || r.details || {}, signatures: r.signatures || [] } };
  render();
  switchWorkspace('depositWorkspace');
  $('filesCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast('File firmato impostato come atto principale.');
}

function readerUseAsAttachment() {
  const r = state.reader.report;
  if (!r) return;
  if (matchesDocument(state.main, state.reader.sourcePath)) {
    toast('Non puoi riallegare l’atto principale o un file con lo stesso nome.', 'error');
    return;
  }
  if (!state.attachments.some(a => a.path === state.reader.sourcePath)) {
    state.attachments.push({ path: state.reader.sourcePath, signedPath: state.reader.sourcePath, signature: { ok: true, extractedSize: r.extractedSize, details: r.signatures?.[0] || r.details || {}, signatures: r.signatures || [] }, sign: true });
  }
  render();
  switchWorkspace('depositWorkspace');
  $('filesCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast('File firmato aggiunto agli allegati.');
}

function bindModalCloseButtons() {
  document.querySelectorAll('[data-close]').forEach(btn => btn.onclick = () => closeModal(btn.dataset.close));
}

async function beginSigning() {
  try {
    if (state.signing.provider === 'external') { $('envelopeCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (!state.main) throw new Error('Carica prima l’atto principale.');
    if (!procedureComplete()) throw new Error('Completa i dati del procedimento.');
    if (!state.dati.signedPath) await ensureDatiAtto();
    openModal('signModal');
    renderLoginStep();
  } catch (e) { toast(e.message, 'error'); }
}

async function buildEnvelope() {
  $('result').innerHTML = '';
  try {
    const attachments = state.attachments.map(a => a.signedPath || a.path);
    const r = await window.ctuPct.buildEnvelope({
      caseData: caseData(),
      mainFile: state.main.signedPath,
      attachments,
      datiAttoSigned: state.dati.signedPath,
      recipientCertificate: state.office.certificatePath
    });
    if (!r) return;
    const corrected = (r.signatures || []).filter(s => s.changed);
    const signerVerified = r.signerConsistency?.status === 'match';
    const resultClass = !r.report.ok ? 'error' : signerVerified ? 'ok' : 'warning';
    const resultTitle = !r.report.ok ? '⚠ Busta generata con controlli non superati'
      : signerVerified ? '✓ Busta generata e controlli locali superati' : '⚠ Busta generata: coerenza firmatario da verificare';
    const signerMessage = signerVerified ? '✓ Coerenza firmatario: C.F. del profilo presente in entrambi i documenti.'
      : '⚠ Coerenza firmatario non verificabile: controlla manualmente il firmatario prima del deposito.';
    $('result').innerHTML = `<div class="result-box ${resultClass}"><strong>${resultTitle}</strong><br>Atto.enc: ${escHtml(r.encPath)}<br>SHA‑256: <code>${escHtml(r.report.sha256)}</code><br>${r.report.checks.map(c => `${c.ok ? '✓' : '✕'} ${escHtml(c.label)}`).join('<br>')}${r.xmlValidation?.valid ? '<br>✓ DatiAtto.xml conforme agli XSD caricati' : ''}<br>${escHtml(signerMessage)}${corrected.length ? `<br>Rimossi i dati di revoca dalle copie di ${corrected.map(s => escHtml(s.fileName)).join(', ')}. Contenuto e firme verificati; originali conservati.` : ''}${r.contentsPath ? `<br>Backup dei file inclusi: ${escHtml(r.contentsPath)}<br>Indicazioni per la conservazione: ${escHtml(r.readmePath)}` : ''}</div>`;
  } catch (e) {
    $('result').innerHTML = `<div class="result-box error"><strong>Errore nella generazione</strong><br>${escHtml(cleanRemoteError(e))}</div>`;
  }
}

function renderProviderConfiguration(provider) {
  const active = $(`${provider}Enabled`).checked;
  const fields = $(`${provider}Config`);
  fields.disabled = !active;
  fields.classList.toggle('hidden', !active);
  $(`${provider}Enabled`).setAttribute('aria-expanded', String(active));
  $(`${provider}Enabled`).setAttribute('aria-controls', fields.id);
}

async function openSettings() {
  state.settings = await window.ctuPct.getSettings();
  state.schema = await window.ctuPct.getSchemaStatus();
  renderSchemaStatus();
  renderPreflight();
  await loadProfessionalProfiles(state.selectedProfessionalProfileId);
  $('professionalProfileEditor').classList.add('hidden');
  const pst = state.settings.pst || {};
  const a = state.settings.arss || {};
  const i = state.settings.infocert || {};
  const n = state.settings.namirial || {};
  for (const provider of ['aruba', 'infocert', 'namirial']) {
    $(`${provider}Enabled`).checked = providerEnabled(provider);
    renderProviderConfiguration(provider);
  }
  $('pstEndpoint').value = pst.endpoint || '';
  $('pstP12').value = pst.clientP12Path || '';
  $('pstP12Password').value = '';
  $('pstP12Password').placeholder = pst.hasClientP12Passphrase ? '•••••••• (salvata)' : 'Password P12';
  $('arssEndpoint').value = a.endpoint || '';
  $('arssDomain').value = a.typeOtpAuth || '';
  $('arssCertId').value = a.certID || 'AS0';
  $('arssHsm').value = a.typeHSM || 'cosign';
  $('infocertBaseUrl').value = i.baseUrl || 'https://api.infocert.digital/signature/v1';
  $('infocertTokenUrl').value = i.tokenUrl || '';
  $('infocertClientId').value = i.clientId || '';
  $('infocertClientSecret').value = '';
  $('infocertClientSecret').placeholder = i.hasClientSecret ? '•••••••• (salvato)' : 'Client secret';
  $('infocertApplicationId').value = i.applicationId || 'ctu-pct-desktop';
  $('infocertAuthType').value = i.preferredAuthType || 'OTPS';
  $('namirialBaseUrl').value = n.baseUrl || '';
  $('namirialHash').value = n.hashAlgorithm || 'SHA256';
  $('namirialLevel').value = n.level || 'B';
  for (const id of ['pstStatus','arssStatus','infocertStatus','namirialStatus']) { $(id).textContent = 'Non testato'; $(id).className = 'connection-status'; }
  renderPstDiagnostics(state.pstDiagnostics);
  applyDebugMode(); renderSchemaStatus();
  if (state.pstSettingsOperation) setPstSettingsOperation(state.pstSettingsOperation);
  else $('pstOperationFeedback').classList.add('hidden');
  openModal('settingsModal');
}

async function testLocalEnvelope() {
  const button = $('testLocalEnvelope');
  if (button.disabled) return;
  const feedback = $('localEnvelopeFeedback');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Collaudo in corso…';
  feedback.className = 'diagnostic-running';
  feedback.innerHTML = '<span class="diagnostic-spinner" aria-hidden="true"></span><span>Seleziona Atto.msg e la cartella dei risultati. La copia viene cifrata e decifrata con un destinatario di test.</span>';
  try {
    const result = await window.ctuPct.testLocalEnvelope();
    if (result?.canceled) { feedback.className = 'hidden'; return; }
    feedback.className = `result-box ${result.ok ? 'ok' : 'error'}`;
    feedback.innerHTML = `<strong>${result.ok ? 'Collaudo locale superato' : 'Collaudo locale: controlli non superati'}</strong><ul>${result.checks.map(check => `<li>${check.ok ? 'OK' : 'Errore'} · ${escHtml(check.label)}</li>`).join('')}</ul><span>Risultati: ${escHtml(result.paths.folder)}</span><p>Atto-test.enc è solo per collaudo. La conformità PST richiede anche la validazione degli schemi e il test sul Model Office.</p>`;
  } catch (error) {
    feedback.className = 'result-box error';
    feedback.innerHTML = `<strong>Collaudo locale non riuscito</strong><br>${escHtml(cleanRemoteError(error))}`;
  } finally {
    button.disabled = false;
    button.setAttribute('aria-busy', 'false');
    button.textContent = 'Collauda Atto.msg in locale';
  }
}

async function collectAndSaveSettings(closeAfter = true) {
  const current = state.settings || await window.ctuPct.getSettings();
  const payload = {
    debugMode: !!state.settings?.debugMode,
    signing: { ...(current.signing || {}), defaultProvider: 'external' },
    pst: {
      ...(current.pst || {}),
      endpoint: $('pstEndpoint').value.trim(),
      clientP12Path: $('pstP12').value.trim(),
      clientP12Passphrase: $('pstP12Password').value,
      keepClientP12Passphrase: !$('pstP12Password').value && !!current.pst?.hasClientP12Passphrase
    },
    arss: {
      ...(current.arss || {}),
      enabled: $('arubaEnabled').checked,
      endpoint: $('arssEndpoint').value.trim(),
      typeOtpAuth: $('arssDomain').value.trim(),
      certID: $('arssCertId').value.trim() || 'AS0',
      typeHSM: $('arssHsm').value.trim() || 'cosign'
    },
    infocert: {
      ...(current.infocert || {}),
      enabled: $('infocertEnabled').checked,
      baseUrl: $('infocertBaseUrl').value.trim() || 'https://api.infocert.digital/signature/v1',
      tokenUrl: $('infocertTokenUrl').value.trim(),
      clientId: $('infocertClientId').value.trim(),
      clientSecret: $('infocertClientSecret').value,
      keepClientSecret: !$('infocertClientSecret').value && !!current.infocert?.hasClientSecret,
      applicationId: $('infocertApplicationId').value.trim() || 'ctu-pct-desktop',
      preferredAuthType: $('infocertAuthType').value || 'OTPS'
    },
    namirial: {
      ...(current.namirial || {}),
      enabled: $('namirialEnabled').checked,
      baseUrl: $('namirialBaseUrl').value.trim(),
      hashAlgorithm: $('namirialHash').value || 'SHA256',
      level: $('namirialLevel').value || 'B'
    }
  };
  state.settings = await window.ctuPct.saveSettings(payload);
  renderProvider();
  renderFiles();
  renderPreflight();
  if (closeAfter) closeModal('settingsModal');
  return state.settings;
}

function showPstOperationFeedback(message, status) {
  const el = $('pstOperationFeedback');
  el.className = `pst-operation-feedback ${status}`;
  el.innerHTML = `${status === 'pending' ? '<span class="diagnostic-spinner" aria-hidden="true"></span>' : ''}<span>${escHtml(message)}</span>`;
}

function setPstSettingsOperation(operation) {
  state.pstSettingsOperation = operation;
  const busy = !!operation;
  $('pstCatalogActions').setAttribute('aria-busy', String(busy));
  for (const [id, action, idle, running] of [
    ['testPst', 'verify', 'Verifica PST', 'Verifica in corso…'],
    ['refreshPst', 'refresh', 'Aggiorna catalogo', 'Aggiornamento in corso…']
  ]) {
    const button = $(id);
    button.disabled = busy;
    button.textContent = operation === action ? running : idle;
    button.setAttribute('aria-busy', String(operation === action));
  }
  if (busy) {
    $('pstStatus').textContent = operation === 'verify' ? 'Verifica…' : 'Aggiornamento…';
    $('pstStatus').className = 'connection-status pending';
    showPstOperationFeedback(operation === 'verify' ? 'Verifica della connessione al PST in corso…' : 'Aggiornamento del catalogo PST in corso…', 'pending');
  }
}

async function testPstConnection() {
  if (state.pstSettingsOperation) return;
  setPstSettingsOperation('verify');
  const el = $('pstStatus');
  try {
    await collectAndSaveSettings(false);
    const r = await window.ctuPct.pstHealth();
    if (!r?.ok) throw new Error(friendlyPstError(r?.message));
    el.textContent = `Connesso · ${r.channel === 'public' ? 'area pubblica' : 'SOAP'}${r.offices ? ` · ${r.offices} uffici` : (r.districts ? ` · ${r.districts} distretti` : '')}`;
    el.className = 'connection-status ok';
    showPstOperationFeedback('Verifica PST completata: connessione riuscita.', 'ok');
  } catch (e) {
    const message = friendlyPstError(e);
    el.textContent = 'Errore'; el.className = 'connection-status error';
    showPstOperationFeedback(`Verifica PST non riuscita. ${message}`, 'error');
    toast(message, 'error');
  } finally {
    setPstSettingsOperation(null);
  }
}

async function refreshPstCatalog() {
  if (state.pstSettingsOperation) return;
  setPstSettingsOperation('refresh');
  const el = $('pstStatus');
  try {
    await collectAndSaveSettings(false);
    const r = await loadOffices('', true, { throwOnError: true });
    const offline = /cache offline/i.test(r.source || '');
    el.textContent = offline ? 'Cache offline' : 'Aggiornato';
    el.className = `connection-status ${offline ? 'warning' : 'ok'}`;
    showPstOperationFeedback(offline ? 'Aggiornamento PST non riuscito. È disponibile l’ultima copia salvata del catalogo.' : 'Catalogo PST aggiornato.', offline ? 'warning' : 'ok');
    if (!offline) toast('Catalogo PST aggiornato.');
  } catch (e) {
    const message = friendlyPstError(e);
    el.textContent = 'Errore'; el.className = 'connection-status error';
    showPstOperationFeedback(`Aggiornamento del catalogo non riuscito. ${message}`, 'error');
    toast(message, 'error');
  } finally {
    $('officeMenu').classList.add('hidden');
    setPstSettingsOperation(null);
  }
}

function renderPstDiagnostics(report) {
  const host = $('pstDiagnosticsResult');
  const exportBtn = $('exportPstDiagnostics');
  if (!host) return;
  if (!report) {
    host.innerHTML = '<div class="diagnostic-empty">Nessuna diagnostica eseguita.</div>';
    if (exportBtn) exportBtn.disabled = true;
    return;
  }
  host.innerHTML = `
    <div class="diagnostic-summary ${report.ok ? 'ok' : 'warning'}">
      <strong>${report.ok ? 'Diagnostica completata senza errori' : 'Diagnostica completata con anomalie'}</strong>
      <span>${escHtml(new Date(report.generatedAt).toLocaleString('it-IT'))} · ${Number(report.durationMs || 0)} ms</span>
    </div>
    <div class="diagnostic-list">
      ${(report.checks || []).map(c => `
        <div class="diagnostic-row ${escHtml(c.status || (c.ok ? 'ok' : 'error'))}">
          <span class="diagnostic-icon">${c.status === 'skipped' ? '—' : c.ok ? '✓' : '!'}</span>
          <div><strong>${escHtml(c.label)}</strong><span>${escHtml(c.detail)}</span></div>
        </div>`).join('')}
    </div>`;
  if (exportBtn) exportBtn.disabled = !report.reportText;
}

async function runPstDiagnostics() {
  const button = $('runPstDiagnostics');
  const result = $('pstDiagnosticsResult');
  if (button) { button.disabled = true; button.textContent = 'Diagnostica in corso…'; }
  if (result) result.innerHTML = '<div class="diagnostic-running"><span class="diagnostic-spinner"></span><span>Controllo DNS, TLS, pagina PST, catalogo e certificati…</span></div>';
  try {
    await collectAndSaveSettings(false);
    state.pstDiagnostics = await window.ctuPct.pstDiagnostics();
    renderPstDiagnostics(state.pstDiagnostics);
  } catch (e) {
    state.pstDiagnostics = null;
    if (result) result.innerHTML = `<div class="diagnostic-fatal"><strong>Diagnostica non completata</strong><span>${escHtml(cleanRemoteError(e))}</span></div>`;
    if ($('exportPstDiagnostics')) $('exportPstDiagnostics').disabled = true;
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Esegui diagnostica'; }
  }
}

async function exportPstDiagnostics() {
  if (!state.pstDiagnostics?.reportText) return;
  try {
    const r = await window.ctuPct.exportPstDiagnostics(state.pstDiagnostics.reportText);
    if (!r?.canceled) toast('Report diagnostico PST esportato.');
  } catch (e) { toast(cleanRemoteError(e), 'error'); }
}

async function testProviderConnection(provider, statusId) {
  const info = PROVIDERS[provider];
  const el = $(statusId); el.textContent = 'Connessione…'; el.className = 'connection-status pending';
  try {
    await collectAndSaveSettings(false);
    const r = await window.ctuPct.signerHealth(provider);
    if (r.ok) {
      el.textContent = provider === 'namirial' ? `Configurato · ${r.version || 'SWS REST'}` : `Connesso · ${r.version || info.short}`;
      el.className = 'connection-status ok';
    } else {
      el.textContent = 'Errore'; el.className = 'connection-status error';
      toast(r.message || `${info.short} non raggiungibile`, 'error');
    }
  } catch (e) { el.textContent = 'Errore'; el.className = 'connection-status error'; toast(e.message, 'error'); }
}

async function openAbout() {
  try {
    const [info, license] = await Promise.all([window.ctuPct.getAppInfo(), window.ctuPct.getLicenseState()]);
    $('aboutVersion').textContent = info.displayVersion || info.version || '—';
    $('aboutUpdated').textContent = info.updatedYear || '—';
    $('aboutAuthor').textContent = info.author;
    $('aboutCopyrightAuthor').textContent = info.author;
    $('aboutLicense').textContent = info.license;
    $('aboutSource').textContent = info.originalSource;
    $('aboutCopyrightYear').textContent = info.updatedYear || '2026';
    $('aboutLicenseText').textContent = license.text;
    $('aboutEnglishLicenseText').textContent = license.englishText;
    $('aboutUsageNotice').textContent = license.notice;
    openModal('aboutModal');
    $('aboutModal').querySelector('[data-close]').focus();
  } catch (e) { toast(cleanRemoteError(e), 'error'); }
}

function renderLicenseGate(license) {
  state.license = license;
  $('licenseText').textContent = license.text;
  $('licenseEnglishText').textContent = license.englishText;
  $('licenseNotice').textContent = license.notice;
  $('licenseAttribution').textContent = license.metadata.shortName;
  $('licenseFeedback').textContent = 'La conferma è conservata su questo computer. Puoi consultare i termini anche dalla schermata Informazioni.';
  $('licenseBody').setAttribute('aria-busy', 'false');
  $('acceptLicense').checked = false;
  $('acceptLicense').disabled = false;
  $('continueLicense').disabled = true;
  $('acceptLicense').focus();
}

function updateLicenseConfirmation() {
  $('continueLicense').disabled = !state.license || !$('acceptLicense').checked;
}

async function acceptTerms() {
  if (!state.license || !$('acceptLicense').checked) return;
  $('continueLicense').disabled = true;
  $('acceptLicense').disabled = true;
  $('licenseFeedback').textContent = 'Salvataggio della conferma e avvio dell’app…';
  try {
    state.license = await window.ctuPct.acceptLicense({ documentHash: state.license.documentHash,
      licenseVersion: state.license.metadata.version, acceptedTerms: true });
    await initializeApp();
  } catch (e) {
    $('licenseFeedback').textContent = cleanRemoteError(e);
    $('acceptLicense').disabled = false;
    updateLicenseConfirmation();
  }
}

function bindLicenseEvents() {
  $('licenseAbout').onclick = openAbout;
  $('openAbout').onclick = openAbout;
  $('openLicenses').onclick = openThirdPartyLicenses;
  $('openLicenseSource').onclick = async () => { try { await window.ctuPct.openLicenseSource(); } catch (e) { toast(cleanRemoteError(e), 'error'); } };
  $('acceptLicense').onchange = updateLicenseConfirmation;
  $('continueLicense').onclick = acceptTerms;
  $('declineLicense').onclick = () => window.ctuPct.quit();
  bindModalCloseButtons();
  window.ctuPct.onAboutRequested(openAbout);
  document.addEventListener('keydown', event => {
    const modal = !$('aboutModal').classList.contains('hidden') ? $('aboutModal')
      : !$('licenseModal').classList.contains('hidden') ? $('licenseModal') : null;
    if (!modal) return;
    if (event.key === 'Escape') { event.preventDefault(); if (modal.id === 'aboutModal') closeModal(modal.id); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button, input, summary, [tabindex="0"]')].filter(el => !el.disabled && el.getClientRects().length);
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
  });
}

async function openThirdPartyLicenses() {
  try { await window.ctuPct.openLicenses(); }
  catch (e) { toast(e.message, 'error'); }
}

function bindEvents() {
  bindDrop('mainDrop', addMain, false);
  bindDrop('attachmentsDrop', addAttachments, true);
  bindDrop('readerDrop', openCadesReader, false);

  $('professionalProfile').addEventListener('change', e => {
    state.selectedProfessionalProfileId = e.target.value;
    if (e.target.value) localStorage.setItem('ctuPct.selectedProfessionalProfileId', e.target.value); else localStorage.removeItem('ctuPct.selectedProfessionalProfileId');
    renderProfessionalProfileSelect(); renderProfessionalProfilesSettings();
  });
  $('newProfessionalProfile').onclick = () => openProfessionalProfileEditor();
  $('cancelProfessionalProfile').onclick = () => $('professionalProfileEditor').classList.add('hidden');
  $('saveProfessionalProfile').onclick = saveProfessionalProfileFromForm;

  $('officeSearch').addEventListener('focus', () => loadOffices($('officeSearch').value));
  $('officeSearch').addEventListener('input', () => { state.office = null; invalidateDatiAtto(); loadOffices($('officeSearch').value); render(); });
  $('officeChevron').onclick = () => loadOffices($('officeSearch').value);
  document.addEventListener('click', e => { if (!e.target.closest('.office-field')) $('officeMenu').classList.add('hidden'); });

  ['rg','year','role','grade','depositEvent','urgent'].forEach(id => $(id).addEventListener('input', () => {
    invalidateDatiAtto();
    render();
  }));
  $('register').addEventListener('change', () => { updateRolesForRegister(); invalidateDatiAtto(); render(); });
  $('envelopeName').addEventListener('input', renderDelivery);
  $('addReference').onclick = addReference;
  $('importSchemas').onclick = importSchemas;
  $('debugMode').onchange = changeDebugMode;
  $('retryStartup').onclick = refreshStartupData;
  $('copyDeliveryPec').onclick = async () => { try { await window.ctuPct.copyText($('deliveryPec').value); toast('PEC copiata.'); } catch (e) { toast(cleanRemoteError(e), 'error'); } };
  $('copyDeliverySubject').onclick = async () => { try { await window.ctuPct.copyText($('deliverySubject').value); toast('Oggetto PEC copiato.'); } catch (e) { toast(cleanRemoteError(e), 'error'); } };

  $('openSignModal').onclick = beginSigning;
  $('build').onclick = buildEnvelope;
  $('testLocalEnvelope').onclick = testLocalEnvelope;
  $('openSettings').onclick = openSettings;
  $('openAbout').onclick = openAbout;
  $('openLicenses').onclick = openThirdPartyLicenses;
  $('readerOpenSettings').onclick = openSettings;
  $('readerChangeFile').onclick = async () => openCadesReader(await window.ctuPct.pickFiles({ multiple: false, filters: [{ name: 'Firma CAdES', extensions: ['p7m'] }] }));
  $('readerOpenOriginal').onclick = readerOpenOriginal;
  $('readerExtractOriginal').onclick = readerExtractOriginal;
  $('readerCopyWithoutRevocation').onclick = readerCopyWithoutRevocation;
  $('readerUseMain').onclick = readerUseAsMain;
  $('readerUseAttachment').onclick = readerUseAsAttachment;
  $('saveSettings').onclick = async () => { try { await collectAndSaveSettings(true); toast('Impostazioni salvate.'); await loadOffices('', true); $('officeMenu').classList.add('hidden'); } catch (e) { toast(e.message, 'error'); } };
  $('testPst').onclick = testPstConnection;
  $('runPstDiagnostics').onclick = runPstDiagnostics;
  $('exportPstDiagnostics').onclick = exportPstDiagnostics;
  $('testArss').onclick = () => testProviderConnection('aruba', 'arssStatus');
  $('testInfocert').onclick = () => testProviderConnection('infocert', 'infocertStatus');
  $('testNamirial').onclick = () => testProviderConnection('namirial', 'namirialStatus');
  $('refreshPst').onclick = refreshPstCatalog;
  for (const provider of ['aruba', 'infocert', 'namirial']) {
    $(`${provider}Enabled`).onchange = () => renderProviderConfiguration(provider);
  }
  $('pickPstP12').onclick = async () => { const p = await window.ctuPct.pickFiles({ multiple: false, filters: [{ name: 'Certificato client', extensions: ['p12','pfx'] }] }); if (p[0]) $('pstP12').value = p[0]; };

  $('signatureProvider').addEventListener('change', e => { setProvider(e.target.value); });

  document.addEventListener('change', e => {
    const idx = e.target.dataset?.signToggle;
    if (idx !== undefined) {
      state.attachments[Number(idx)].sign = e.target.checked;
      render();
    }
  });

  document.addEventListener('click', e => {
    const editProfile = e.target.closest('[data-profile-edit]');
    if (editProfile) return openProfessionalProfileEditor(state.professionalProfiles.find(p => p.id === editProfile.dataset.profileEdit));
    const deleteProfile = e.target.closest('[data-profile-delete]');
    if (deleteProfile) return deleteProfessionalProfile(deleteProfile.dataset.profileDelete);
    const signatureBtn = e.target.closest('[data-signature-path]');
    if (signatureBtn) return openSignatureDetails(signatureBtn.dataset.signaturePath, Number(signatureBtn.dataset.signatureIndex || 0));
    const readerSignature = e.target.closest('[data-reader-signature]');
    if (readerSignature && state.reader.report) return renderSignatureDetailsModal(state.reader.report.signatures[Number(readerSignature.dataset.readerSignature)] || {}, state.reader.sourcePath, state.reader.report);
    const datiExport = e.target.closest('[data-dati-export]');
    if (datiExport) return exportDatiAtto();
    const datiLoad = e.target.closest('[data-dati-load]');
    if (datiLoad) return loadExternalDatiSignature();
    const externalSign = e.target.closest('[data-external-sign]');
    if (externalSign) return loadExternalSignature(externalSign.dataset.externalSign, externalSign.dataset.externalIndex ?? null);
    const remove = e.target.closest('[data-remove]');
    if (remove) {
      if (remove.dataset.remove === 'main') state.main = null;
      else state.attachments.splice(Number(remove.dataset.remove), 1);
      render();
    }
  });

  document.querySelectorAll('.workspace-nav').forEach(btn => btn.onclick = () => switchWorkspace(btn.dataset.workspace));

  document.querySelectorAll('.step-nav').forEach(btn => btn.onclick = () => {
    if (btn.classList.contains('step-disabled')) {
      $('envelopeCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    document.querySelectorAll('.step-nav').forEach(x => x.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.scroll).scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.querySelectorAll('.modal-backdrop').forEach(m => m.addEventListener('click', e => { if (e.target === m) closeModal(m.id); }));
  bindModalCloseButtons();
}

async function initializeApp() {
  state.profile = await window.ctuPct.getProfile();
  state.professionalProfileSchema = await window.ctuPct.getProfessionalProfileSchema();
  await loadProfessionalProfiles();
  state.settings = await window.ctuPct.getSettings();
  applyDebugMode();
  state.signing.provider = 'external';
  state.startup = await window.ctuPct.getStartupData();
  state.schema = state.startup.schema;
  state.profile = await window.ctuPct.getProfile();
  renderSchemaStatus();
  $('profile').textContent = JSON.stringify({
    pctProfile: state.profile,
    professionalProfileSchema: state.professionalProfileSchema,
    selectedProfessionalProfile: selectedProfessionalProfile(),
    integrations: {
      pst: { mode: state.settings.pst?.mode || 'auto', public: state.settings.pst?.publicEnabled !== false, soapFallbackConfigured: !!state.settings.pst?.endpoint },
      aruba: { configured: !!state.settings.arss?.endpoint, mode: state.settings.arss?.mode, typeOtpAuth: state.settings.arss?.typeOtpAuth || '' },
      infocert: { configured: !!state.settings.infocert?.baseUrl && !!state.settings.infocert?.tokenUrl && !!state.settings.infocert?.clientId && !!state.settings.infocert?.hasClientSecret, baseUrl: state.settings.infocert?.baseUrl || '' },
      namirial: { configured: !!state.settings.namirial?.baseUrl, baseUrl: state.settings.namirial?.baseUrl || '' }
    }
  }, null, 2);
  bindEvents();
  switchWorkspace('depositWorkspace');
  renderProvider();
  try { await loadOffices(''); $('officeMenu').classList.add('hidden'); } catch {}
  render();
  refreshStartupData();
  $('appShell').inert = false;
  $('licenseModal').classList.add('hidden');
}

(async () => {
  bindLicenseEvents();
  try {
    const license = await window.ctuPct.getLicenseState();
    if (license.accepted) { state.license = license; await initializeApp(); }
    else renderLicenseGate(license);
  } catch (e) {
    $('licenseFeedback').textContent = cleanRemoteError(e);
    $('licenseBody').setAttribute('aria-busy', 'false');
  }
})();
