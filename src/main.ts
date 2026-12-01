import '@fontsource/fraunces/600.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';
import { analyzeAll, LEVEL_LABEL, supplierKey, type StoredInvoice, type Verdict, type SupplierProfile } from './analyze';
import { checkIban, formatIban, formatSiren, maskIban, COUNTRY_NAMES } from './ids';
import { load, save, emptyDecisions, type State } from './store';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const euros = (n: number | null) => (n === null ? '—' : n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
const frDate = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sans date');

let state: State = { invoices: [], decisions: emptyDecisions() };
let analysis = analyzeAll([], state.decisions);
let view: { tab: 'alertes' | 'toutes' | 'fournisseurs'; selected: string | null } = { tab: 'alertes', selected: null };

function recompute() { analysis = analyzeAll(state.invoices, state.decisions); }
async function persist() { recompute(); await save(state); render(); }

let toastT: ReturnType<typeof setTimeout>;
function toast(msg: string) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3400); }

// ---------- Ajout de factures ----------
async function addFiles(files: File[]) {
  const ok: string[] = [], failed: string[] = [];
  const { readInvoiceFile } = await import('./pdf'); // pdf.js chargé seulement quand on en a besoin
  for (const file of files) {
    try {
      const data = await readInvoiceFile(file);
      const dupe = state.invoices.find((i) => i.fileName === file.name && i.data.number === data.number && i.data.total === data.total);
      if (dupe) { failed.push(`${file.name} : déjà ajoutée`); continue; }
      const id = crypto.randomUUID();
      state.invoices.push({ id, fileName: file.name, addedAt: new Date().toISOString(), data });
      ok.push(id);
    } catch (e) {
      failed.push(`${file.name} : ${(e as Error).message}`);
    }
  }
  recompute();
  // On ouvre la facture la plus inquiétante parmi celles qu'on vient d'ajouter
  const rank = { danger: 0, warn: 1, ok: 2 };
  const worst = ok.map((id) => analysis.verdicts.get(id)!).sort((a, b) => rank[a.level] - rank[b.level])[0];
  if (worst) { view.selected = worst.invoiceId; view.tab = worst.level === 'ok' ? 'toutes' : 'alertes'; }
  await persist();
  const dangers = ok.filter((id) => analysis.verdicts.get(id)!.level === 'danger').length;
  toast(`${ok.length} facture${ok.length > 1 ? 's' : ''} examinée${ok.length > 1 ? 's' : ''}${dangers ? ` · ${dangers} à ne pas payer sans vérifier` : ''}${failed.length ? ` · ${failed.length} non lue${failed.length > 1 ? 's' : ''}` : ''}`);
  if (failed.length) console.warn(failed.join('\n'));
  if (failed.length && !ok.length) toast(failed[0]!);
}

async function loadDemo() {
  const btn = document.querySelector<HTMLButtonElement>('[data-demo]');
  if (btn) { btn.disabled = true; btn.textContent = 'Chargement des factures d\'exemple…'; }
  const names: string[] = await (await fetch('/demo/index.json')).json();
  const files = await Promise.all(names.map(async (n) => new File([await (await fetch(`/demo/${n}`)).blob()], n, { type: 'application/pdf' })));
  await addFiles(files);
}

// ---------- Rendu ----------
const LEVEL_ICON = { danger: '!', warn: '?', ok: '✓' };
const sorted = () => [...state.invoices].sort((a, b) => (b.data.date || b.addedAt).localeCompare(a.data.date || a.addedAt));

function render() {
  $('#top-actions').hidden = state.invoices.length === 0;
  if (!state.invoices.length) return renderWelcome();
  const counts = { danger: 0, warn: 0, ok: 0 };
  analysis.verdicts.forEach((v) => counts[v.level]++);
  const list = view.tab === 'alertes' ? sorted().filter((i) => analysis.verdicts.get(i.id)!.level !== 'ok') : sorted();
  if (!view.selected || !state.invoices.some((i) => i.id === view.selected)) view.selected = (list[0] ?? sorted()[0])!.id;

  $('#app').innerHTML = `
    <section class="summary">
      <div class="sum danger"><b>${counts.danger}</b><span>à ne pas payer sans vérifier</span></div>
      <div class="sum warn"><b>${counts.warn}</b><span>à vérifier</span></div>
      <div class="sum ok"><b>${counts.ok}</b><span>sans souci</span></div>
      <div class="sum neutral"><b>${analysis.profiles.size}</b><span>fournisseurs connus</span></div>
    </section>
    <div class="workspace">
      <aside class="side">
        <nav class="tabs" role="tablist">
          <button role="tab" data-tab="alertes" aria-selected="${view.tab === 'alertes'}">À vérifier <span>${counts.danger + counts.warn}</span></button>
          <button role="tab" data-tab="toutes" aria-selected="${view.tab === 'toutes'}">Toutes <span>${state.invoices.length}</span></button>
          <button role="tab" data-tab="fournisseurs" aria-selected="${view.tab === 'fournisseurs'}">Fournisseurs <span>${analysis.profiles.size}</span></button>
        </nav>
        ${view.tab === 'fournisseurs' ? renderSupplierList() : `<ul class="list">${list.length ? list.map(renderRow).join('') : '<li class="empty">Aucune facture à vérifier. Tout est en ordre.</li>'}</ul>`}
      </aside>
      <section class="detail" id="detail">${view.tab === 'fournisseurs' ? renderSupplierDetail() : renderDetail(view.selected!)}</section>
    </div>`;
}

function renderRow(inv: StoredInvoice) {
  const v = analysis.verdicts.get(inv.id)!;
  return `<li><button class="row ${v.level}" data-select="${inv.id}" aria-current="${inv.id === view.selected}">
    <i class="pill ${v.level}" aria-label="${LEVEL_LABEL[v.level]}">${LEVEL_ICON[v.level]}</i>
    <span class="row-main"><strong>${esc(inv.data.supplierName || 'Fournisseur inconnu')}</strong><small>${esc(inv.data.number || inv.fileName)} · ${frDate(inv.data.date)}</small></span>
    <span class="row-amount">${euros(inv.data.total)}</span></button></li>`;
}

function renderDetail(id: string) {
  const inv = state.invoices.find((i) => i.id === id)!;
  const v = analysis.verdicts.get(id)!, d = inv.data;
  const prof = analysis.profiles.get(v.supplierKey);
  const order = { danger: 0, warn: 1, info: 2 };
  const alerts = [...v.alerts].sort((a, b) => order[a.severity] - order[b.severity]);
  const ibanAlert = alerts.find((a) => a.code === 'iban_changed' || a.code === 'iban_foreign' || a.code === 'iban_shared');
  return `
    <div class="verdict ${v.level}">
      <span class="verdict-icon">${LEVEL_ICON[v.level]}</span>
      <div><h1>${LEVEL_LABEL[v.level]}</h1>
        <p>${esc(d.supplierName || 'Fournisseur inconnu')} · ${euros(d.total)} · facture ${esc(d.number || 'sans numéro')} du ${frDate(d.date)}</p></div>
    </div>
    ${alerts.length ? `<ul class="alerts">${alerts.map((a) => `
      <li class="alert ${a.severity}">
        <h2>${esc(a.title)}</h2><p>${esc(a.detail)}</p>
        ${a.severity !== 'danger' || a.code === 'siren_missing' ? `<button class="link" data-dismiss="${a.code}">Ce n'est pas un problème, masquer</button>` : ''}
      </li>`).join('')}</ul>` : '<p class="all-good">Vigie n\'a rien trouvé d\'anormal sur cette facture.</p>'}
    ${ibanAlert && d.ibans[0] && checkIban(d.ibans[0]).valid ? `
      <div class="verify">
        <h2>Avant de payer : vérifiez par téléphone</h2>
        <ol>
          <li>Appelez ${esc(prof?.name ?? 'le fournisseur')} au <b>numéro que vous aviez déjà</b> (devis, ancien courrier, site officiel), jamais celui de cette facture ou de l'e-mail.</li>
          <li>Demandez-lui de vous <b>lire</b> les 4 derniers caractères de son IBAN. Ne les lui dictez pas.</li>
          <li>S'il confirme <b>${esc(d.ibans[0].slice(-4))}</b>, enregistrez la vérification. Sinon, ne payez pas et prévenez votre banque.</li>
        </ol>
        <form class="verify-form" data-trust="${esc(d.ibans[0])}">
          <input name="note" placeholder="Qui avez-vous eu au téléphone ? (facultatif)" maxlength="120">
          <button class="btn">J'ai vérifié, cet IBAN est le bon</button>
        </form>
      </div>` : ''}
    <dl class="facts">
      <dt>Fournisseur</dt><dd>${esc(d.supplierName || '—')}${d.country && d.country !== 'FR' ? ` (${esc(COUNTRY_NAMES[d.country] ?? d.country)})` : ''}</dd>
      <dt>SIREN</dt><dd>${d.siren ? `<span class="mono">${formatSiren(d.siren)}</span> <a href="https://annuaire-entreprises.data.gouv.fr/entreprise/${d.siren}" target="_blank" rel="noopener">voir sur l'annuaire officiel</a>` : '—'}</dd>
      <dt>IBAN demandé</dt><dd>${d.ibans.length ? d.ibans.map((i) => { const c = checkIban(i); return `<span class="mono ${c.valid ? '' : 'bad'}">${formatIban(i)}</span> <small>${c.valid ? esc(COUNTRY_NAMES[c.country] ?? c.country) : esc(c.reason)}</small>`; }).join('<br>') : '—'}</dd>
      ${d.emails.length ? `<dt>E-mail</dt><dd>${d.emails.map(esc).join(', ')}</dd>` : ''}
      <dt>Échéance</dt><dd>${frDate(d.dueDate)}</dd>
      <dt>Lecture</dt><dd>${d.source === 'facturx' ? 'Données Factur-X (fiables)' : d.source === 'ubl' ? 'Données UBL (fiables)' : 'Texte du PDF (à contrôler)'} · ${esc(inv.fileName)}</dd>
    </dl>
    ${prof ? renderFingerprint(prof, d.ibans) : ''}
    <p class="detail-foot"><button class="link danger" data-remove="${inv.id}">Retirer cette facture de Vigie</button></p>`;
}

function renderFingerprint(p: SupplierProfile, current: string[] = []) {
  const trusted = state.decisions.trustedIbans[p.key] ?? {};
  const known = Object.entries(p.ibans);
  const amounts = p.amounts;
  return `<section class="print">
    <h2>Ce que Vigie sait de ${esc(p.name)}</h2>
    <p class="muted">${p.invoices.length} facture${p.invoices.length > 1 ? 's' : ''}${amounts.length > 1 ? `, de ${euros(Math.min(...amounts))} à ${euros(Math.max(...amounts))}` : amounts.length ? `, ${euros(amounts[0]!)}` : ''}${p.emailsDomains.length ? ` · écrit depuis ${p.emailsDomains.map(esc).join(', ')}` : ''}</p>
    <ul class="ibans">${known.length ? known.map(([iban, e]) => `
      <li class="${current.includes(iban) ? 'current' : ''}"><span class="mono">${maskIban(iban)}</span>
        <small>${e.count} facture${e.count > 1 ? 's' : ''} depuis le ${frDate(e.first)}${trusted[iban] ? ` · vérifié le ${new Date(trusted[iban]!.at).toLocaleDateString('fr-FR')}${trusted[iban]!.note ? ` (${esc(trusted[iban]!.note)})` : ''}` : ''}</small></li>`).join('') : '<li class="muted">Aucun compte de confiance pour l\'instant.</li>'}</ul>
  </section>`;
}

function renderSupplierList() {
  const profs = [...analysis.profiles.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (!view.selected?.startsWith('siren:') && !view.selected?.startsWith('nom:')) view.selected = profs[0]?.key ?? null;
  return `<ul class="list">${profs.map((p) => {
    const levels = p.invoices.map((id) => analysis.verdicts.get(id)!.level);
    const lvl = levels.includes('danger') ? 'danger' : levels.includes('warn') ? 'warn' : 'ok';
    return `<li><button class="row ${lvl}" data-supplier="${esc(p.key)}" aria-current="${p.key === view.selected}">
      <i class="pill ${lvl}">${LEVEL_ICON[lvl]}</i>
      <span class="row-main"><strong>${esc(p.name)}</strong><small>${p.siren ? formatSiren(p.siren) : 'sans SIREN'} · ${Object.keys(p.ibans).length} compte${Object.keys(p.ibans).length > 1 ? 's' : ''} connu${Object.keys(p.ibans).length > 1 ? 's' : ''}</small></span>
      <span class="row-amount">${p.invoices.length}</span></button></li>`;
  }).join('')}</ul>`;
}

function renderSupplierDetail() {
  const p = view.selected ? analysis.profiles.get(view.selected) : undefined;
  if (!p) return '';
  const invs = p.invoices.map((id) => state.invoices.find((i) => i.id === id)!).reverse();
  return `<div class="supplier-head"><h1>${esc(p.name)}</h1>
      <p>${p.siren ? `SIREN <span class="mono">${formatSiren(p.siren)}</span> · <a href="https://annuaire-entreprises.data.gouv.fr/entreprise/${p.siren}" target="_blank" rel="noopener">annuaire officiel</a>` : 'Pas de SIREN connu'}${p.names.length > 1 ? ` · aussi appelé ${p.names.filter((n) => n !== p.name).map(esc).join(', ')}` : ''}</p></div>
    ${renderFingerprint(p)}
    <h2 class="sub">Factures</h2>
    <ul class="list compact">${invs.map(renderRow).join('')}</ul>`;
}

function renderWelcome() {
  $('#app').innerHTML = `
    <section class="welcome">
      <div class="welcome-text">
        <h1>Le faux RIB ne passera pas.</h1>
        <p class="lede">Un escroc imite la facture d'un de vos fournisseurs, avec un autre IBAN. Vous payez, l'argent est perdu. Vigie compare chaque facture reçue à l'historique du fournisseur et vous prévient <em>avant</em> le virement.</p>
        <ul class="checks">
          <li><b>Changement d'IBAN</b> chez un fournisseur habituel, compte à l'étranger, même compte pour deux entreprises</li>
          <li><b>SIREN impossible</b>, e-mail qui imite le vrai domaine, nom qui change</li>
          <li><b>Doublons</b> et <b>montants anormaux</b>, pour ne jamais payer deux fois</li>
        </ul>
      </div>
      <div class="dropzone" id="dropzone">
        <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M14 6h14l10 10v26H14z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M28 6v10h10M26 24v12M20 30l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <h2>Déposez les factures que vous avez reçues</h2>
        <p>PDF Factur-X, PDF classiques ou fichiers XML. Commencez par quelques factures anciennes de vos fournisseurs : Vigie apprend leurs habitudes.</p>
        <label class="btn big">Choisir des factures<input type="file" id="pick-welcome" accept=".pdf,.xml,application/pdf,text/xml" multiple hidden></label>
        <button class="link" data-demo>Essayer avec 11 factures d'exemple (dont une arnaque)</button>
      </div>
    </section>
    <p class="fine">Vigie fonctionne entièrement dans votre navigateur : vos factures ne sont envoyées à aucun serveur. Elles sont gardées sur cet ordinateur jusqu'à ce que vous les effaciez.</p>`;
  $('#pick-welcome').addEventListener('change', (e) => { const t = e.target as HTMLInputElement; addFiles([...(t.files ?? [])]); t.value = ''; });
}

// ---------- Événements (délégation) ----------
$('#app').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as typeof view.tab | undefined;
  if (tab) { view.tab = tab; view.selected = null; return render(); }
  const sel = t.closest<HTMLElement>('[data-select]')?.dataset.select;
  if (sel) { view.selected = sel; if (view.tab === 'fournisseurs') view.tab = 'toutes'; render(); return document.querySelector('#detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  const sup = t.closest<HTMLElement>('[data-supplier]')?.dataset.supplier;
  if (sup) { view.selected = sup; return render(); }
  if (t.closest('[data-demo]')) return loadDemo();
  const dismiss = t.closest<HTMLElement>('[data-dismiss]')?.dataset.dismiss;
  if (dismiss && view.selected) {
    (state.decisions.dismissed[view.selected] ??= []).push(dismiss);
    toast('Alerte masquée pour cette facture'); return persist();
  }
  const remove = t.closest<HTMLElement>('[data-remove]')?.dataset.remove;
  if (remove && confirm('Retirer cette facture de Vigie ? Le fichier sur votre ordinateur n\'est pas touché.')) {
    state.invoices = state.invoices.filter((i) => i.id !== remove);
    delete state.decisions.dismissed[remove];
    view.selected = null; toast('Facture retirée'); return persist();
  }
});
$('#app').addEventListener('submit', async (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>('[data-trust]');
  if (!form || !view.selected) return;
  e.preventDefault();
  const inv = state.invoices.find((i) => i.id === view.selected)!;
  const key = supplierKey(inv.data), iban = form.dataset.trust!;
  (state.decisions.trustedIbans[key] ??= {})[iban] = { at: new Date().toISOString(), note: String(new FormData(form).get('note') ?? '').trim() };
  toast(`IBAN ${maskIban(iban)} enregistré comme vérifié pour ${inv.data.supplierName}`);
  await persist();
});

// Glisser-déposer n'importe où dans la page
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('#drop-overlay').hidden = false; } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('#drop-overlay').hidden = true;
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => /\.(pdf|xml)$/i.test(f.name));
  if (files.length) addFiles(files); else toast('Déposez des fichiers PDF ou XML');
});

$('#pick').addEventListener('change', (e) => { const t = e.target as HTMLInputElement; addFiles([...(t.files ?? [])]); t.value = ''; });
$('#home').addEventListener('click', (e) => { e.preventDefault(); view = { tab: 'alertes', selected: null }; render(); });
$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'vigie', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `vigie-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
});
$('#restore').addEventListener('change', async (e) => {
  const t = e.target as HTMLInputElement, f = t.files?.[0]; t.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'vigie' || !Array.isArray(data.invoices)) throw new Error();
    state = { invoices: data.invoices, decisions: data.decisions ?? emptyDecisions() };
    view.selected = null; await persist(); toast(`${state.invoices.length} factures restaurées`);
  } catch { toast('Ce fichier n\'est pas une sauvegarde Vigie'); }
});
$('#wipe').addEventListener('click', async () => {
  if (!confirm('Effacer toutes les factures et vérifications enregistrées dans Vigie ?')) return;
  state = { invoices: [], decisions: emptyDecisions() }; view = { tab: 'alertes', selected: null };
  await persist(); toast('Tout est effacé');
});

// ---------- Démarrage ----------
state = await load();
recompute();
render();
if (new URLSearchParams(location.search).has('demo') && !state.invoices.length) loadDemo();
