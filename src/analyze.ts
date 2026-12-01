// Cœur de Vigie : rejouer l'historique des factures reçues, construire l'empreinte de chaque
// fournisseur, et expliquer en clair ce qui cloche sur chaque nouvelle facture.
import { checkIban, checkSiren, COUNTRY_NAMES, maskIban, formatIban } from './ids';
import type { InvoiceData } from './extract';

export type Severity = 'danger' | 'warn' | 'info';
export interface Alert { code: string; severity: Severity; title: string; detail: string }

export interface StoredInvoice {
  id: string;
  fileName: string;
  addedAt: string;        // ISO
  data: InvoiceData;
}

/** Décisions de l'utilisateur : IBAN vérifiés par téléphone, alertes classées. */
export interface Decisions {
  trustedIbans: Record<string, Record<string, { at: string; note: string }>>; // fournisseur -> iban -> preuve
  dismissed: Record<string, string[]>;                                          // facture -> codes d'alerte ignorés
}

export interface SupplierProfile {
  key: string;
  name: string;
  names: string[];
  siren: string;
  country: string;
  ibans: Record<string, { first: string; last: string; count: number }>;
  emailsDomains: string[];
  amounts: number[];
  invoices: string[];
}

export interface Verdict { invoiceId: string; level: 'danger' | 'warn' | 'ok'; alerts: Alert[]; supplierKey: string }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(sas|sarl|sasu|eurl|sa|sci|scop|ets|etablissements?|societe|ste)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export const supplierKey = (d: InvoiceData) => (d.siren ? `siren:${d.siren}` : `nom:${norm(d.supplierName) || 'inconnu'}`);

const domain = (email: string) => email.split('@')[1]?.toLowerCase() ?? '';
const euros = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const frDate = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR') : 'date inconnue');

/** Ressemblance simple entre deux noms (0..1), pour repérer un nom d'expéditeur différent sous le même SIREN. */
function similarity(a: string, b: string) {
  const A = new Set(norm(a).split(' ').filter(Boolean)), B = new Set(norm(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 1;
  let inter = 0; A.forEach((w) => { if (B.has(w)) inter++; });
  return inter / Math.min(A.size, B.size);
}

/** Ordre de rejeu : date de facture, puis date d'ajout. */
const chronological = (a: StoredInvoice, b: StoredInvoice) =>
  (a.data.date || a.addedAt.slice(0, 10)).localeCompare(b.data.date || b.addedAt.slice(0, 10)) || a.addedAt.localeCompare(b.addedAt);

export function analyzeAll(invoices: StoredInvoice[], decisions: Decisions) {
  const profiles = new Map<string, SupplierProfile>();
  const ibanOwners = new Map<string, Set<string>>(); // iban -> fournisseurs qui l'ont utilisé
  const verdicts = new Map<string, Verdict>();

  for (const inv of [...invoices].sort(chronological)) {
    const d = inv.data, key = supplierKey(d), alerts: Alert[] = [];
    const p = profiles.get(key);
    const trusted = decisions.trustedIbans[key] ?? {};
    const when = d.date || inv.addedAt.slice(0, 10);

    // --- Identité de l'entreprise ---
    if (d.siren) {
      if (!checkSiren(d.siren).valid) alerts.push({ code: 'siren_invalid', severity: 'danger', title: 'Numéro SIREN impossible',
        detail: `Le SIREN ${d.siren} ne respecte pas la clé de contrôle officielle : aucune entreprise ne peut porter ce numéro. Signe fréquent d'une facture fabriquée.` });
    } else {
      alerts.push({ code: 'siren_missing', severity: 'info', title: 'Pas de SIREN sur la facture',
        detail: 'Une facture française doit mentionner le SIREN ou le SIRET du vendeur. Son absence ne prouve rien, mais elle empêche de vérifier qui vous paie réellement.' });
    }
    if (p && d.supplierName && similarity(d.supplierName, p.name) < 0.5) alerts.push({ code: 'name_changed', severity: 'warn', title: 'Nom de fournisseur différent',
      detail: `Ce SIREN facturait jusqu'ici sous le nom « ${p.name} », cette facture porte « ${d.supplierName} ».` });

    // --- Coordonnées bancaires ---
    if (!d.ibans.length) alerts.push({ code: 'no_iban', severity: 'info', title: 'Aucun IBAN trouvé',
      detail: 'Vigie n\'a pas trouvé de coordonnées bancaires sur cette facture. Si un RIB vous est envoyé à part (par e-mail, par exemple), redoublez de prudence.' });
    for (const iban of d.ibans) {
      const chk = checkIban(iban);
      if (!chk.valid) {
        alerts.push({ code: 'iban_invalid', severity: 'danger', title: 'IBAN invalide',
          detail: `L'IBAN ${formatIban(iban)} est faux (${chk.reason}). Un virement vers ce compte échouerait, ou la facture a été retouchée.` });
        continue;
      }
      const isTrusted = Boolean(trusted[iban]);
      if (p && !p.ibans[iban] && !isTrusted) {
        const known = Object.keys(p.ibans).map(maskIban).join(', ');
        alerts.push({ code: 'iban_changed', severity: 'danger', title: 'Nouvel IBAN pour ce fournisseur',
          detail: `${p.name} vous a toujours fait payer sur ${known}. Cette facture demande un virement vers ${maskIban(iban)}. C'est exactement le scénario de l'arnaque au faux RIB : appelez le fournisseur au numéro que vous connaissez (pas celui de la facture ou de l'e-mail) avant de payer.` });
      }
      const supplierCountry = d.country || (d.siren ? 'FR' : '');
      if (supplierCountry && chk.country !== supplierCountry && !isTrusted) alerts.push({ code: 'iban_foreign', severity: 'warn', title: 'Compte bancaire à l\'étranger',
        detail: `Le fournisseur est en ${COUNTRY_NAMES[supplierCountry] ?? supplierCountry}, mais le compte est ouvert en ${COUNTRY_NAMES[chk.country] ?? chk.country}. Ce n'est pas toujours anormal (certaines banques en ligne), mais c'est fréquent dans les fraudes.` });
      const owners = ibanOwners.get(iban);
      if (owners && [...owners].some((k) => k !== key)) {
        const others = [...owners].filter((k) => k !== key).map((k) => profiles.get(k)?.name ?? k).join(', ');
        alerts.push({ code: 'iban_shared', severity: 'danger', title: 'IBAN déjà utilisé par une autre entreprise',
          detail: `Ce compte a déjà servi à encaisser les factures de : ${others}. Deux entreprises différentes ne partagent pas un compte : vérifiez avant tout paiement.` });
      }
    }

    // --- Montant et doublons ---
    if (p && d.total !== null) {
      const same = p.invoices.map((id) => invoices.find((i) => i.id === id)!).filter(Boolean);
      const dup = same.find((o) => d.number && o.data.number === d.number);
      if (dup) alerts.push({ code: 'duplicate', severity: 'warn', title: 'Facture déjà reçue',
        detail: `Le numéro ${d.number} figure déjà dans vos factures (${dup.fileName}). Attention au double paiement.` });
      else {
        const twin = same.find((o) => o.data.total === d.total && Math.abs(new Date(o.data.date || o.addedAt).getTime() - new Date(when).getTime()) < 8 * 864e5);
        if (twin) alerts.push({ code: 'near_duplicate', severity: 'info', title: 'Montant identique la même semaine',
          detail: `Une facture de ${euros(d.total)} de ce fournisseur date déjà du ${frDate(twin.data.date)}. Vérifiez qu'il ne s'agit pas de la même prestation.` });
      }
      const amounts = p.amounts;
      if (amounts.length >= 3) {
        const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
        const sd = Math.sqrt(amounts.reduce((a, b) => a + (b - mean) ** 2, 0) / amounts.length);
        const max = Math.max(...amounts);
        if (d.total > max * 1.5 && d.total > mean + 3 * Math.max(sd, mean * 0.05)) alerts.push({ code: 'amount_unusual', severity: 'warn', title: 'Montant inhabituel',
          detail: `${euros(d.total)}, alors que les factures de ce fournisseur vont jusqu'ici de ${euros(Math.min(...amounts))} à ${euros(max)} (moyenne ${euros(mean)}).` });
      }
    }

    // --- Contact ---
    if (p && d.emails.length && p.emailsDomains.length) {
      const fresh = d.emails.map(domain).filter((x) => x && !p.emailsDomains.includes(x));
      if (fresh.length) alerts.push({ code: 'email_changed', severity: 'warn', title: 'Adresse e-mail différente',
        detail: `Nouveau domaine : ${fresh.join(', ')} (habituellement : ${p.emailsDomains.join(', ')}). Les escrocs utilisent souvent un domaine qui ressemble à l'original.` });
    }
    if (!p) alerts.push({ code: 'new_supplier', severity: 'info', title: 'Premier contact avec ce fournisseur',
      detail: 'Vigie n\'a encore aucune référence pour comparer. Si vous ne connaissez pas cette entreprise, vérifiez son existence avant de payer.' });

    const dismissed = new Set(decisions.dismissed[inv.id] ?? []);
    const visible = alerts.filter((a) => !dismissed.has(a.code));
    const level = visible.some((a) => a.severity === 'danger') ? 'danger' : visible.some((a) => a.severity === 'warn') ? 'warn' : 'ok';
    verdicts.set(inv.id, { invoiceId: inv.id, level, alerts: visible, supplierKey: key });

    // --- Mise à jour de l'empreinte (après analyse : la facture ne se compare pas à elle-même) ---
    const prof: SupplierProfile = p ?? { key, name: d.supplierName || 'Fournisseur sans nom', names: [], siren: d.siren, country: d.country, ibans: {}, emailsDomains: [], amounts: [], invoices: [] };
    if (d.supplierName && !prof.names.includes(d.supplierName)) prof.names.push(d.supplierName);
    // Un IBAN signalé « nouveau » n'entre dans l'empreinte qu'une fois vérifié par l'utilisateur
    for (const iban of d.ibans) {
      if (!checkIban(iban).valid) continue;
      const accepted = !p || prof.ibans[iban] || trusted[iban] || dismissed.has('iban_changed');
      if (accepted) {
        const e = prof.ibans[iban] ?? { first: when, last: when, count: 0 };
        e.count++; e.last = when; prof.ibans[iban] = e;
      }
      if (!ibanOwners.has(iban)) ibanOwners.set(iban, new Set());
      ibanOwners.get(iban)!.add(key);
    }
    // Une facture suspecte ne doit pas « apprendre » ses habitudes au fournisseur (domaine, montant)
    if (level !== 'danger') {
      d.emails.map(domain).forEach((x) => { if (x && !prof.emailsDomains.includes(x)) prof.emailsDomains.push(x); });
      if (d.total !== null) prof.amounts.push(d.total);
    }
    prof.invoices.push(inv.id);
    profiles.set(key, prof);
  }
  return { profiles, verdicts };
}

export const LEVEL_LABEL = { danger: 'Ne payez pas sans vérifier', warn: 'À vérifier', ok: 'Rien à signaler' } as const;
