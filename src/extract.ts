// Extraction des informations utiles d'une facture reçue : Factur-X/CII, UBL, ou texte brut d'un PDF.
import { checkIban, checkSiren, normalizeIban } from './ids';

export interface InvoiceData {
  source: 'facturx' | 'ubl' | 'texte';
  supplierName: string;
  siren: string;          // 9 chiffres, vide si inconnu
  vat: string;
  country: string;        // pays du fournisseur (ISO), FR par défaut si SIREN
  ibans: string[];        // normalisés
  bic: string;
  emails: string[];
  number: string;
  date: string;           // AAAA-MM-JJ
  dueDate: string;
  total: number | null;   // montant à payer
  currency: string;
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const text = (src: string, tag: string) => {
  const m = src.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? decode(m[1]!.replace(/<[^>]+>/g, '').trim()) : '';
};
const block = (src: string, tag: string) => (src.match(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`)) ?? [''])[0];
const all = (src: string, tag: string) => [...src.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => decode(m[1]!.replace(/<[^>]+>/g, '').trim()));
const ymd = (d: string) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : '');
const num = (s: string) => { const v = parseFloat(s.replace(',', '.')); return Number.isFinite(v) ? v : null; };
const uniq = <T,>(a: T[]) => [...new Set(a.filter(Boolean))];

/** Factur-X / ZUGFeRD (syntaxe CII). Le fournisseur est le « SellerTradeParty ». */
export function parseCII(xml: string): InvoiceData {
  const doc = block(xml, 'rsm:ExchangedDocument');
  const seller = block(xml, 'ram:SellerTradeParty');
  const legal = block(seller, 'ram:SpecifiedLegalOrganization');
  const sirenRaw = text(legal, 'ram:ID') || (seller.match(/<ram:GlobalID[^>]*schemeID="0002"[^>]*>(\d+)</)?.[1] ?? '');
  const vat = (seller.match(/<ram:SpecifiedTaxRegistration>[\s\S]*?<ram:ID[^>]*schemeID="VA"[^>]*>([^<]+)</) ?? [])[1] ?? '';
  const summ = block(xml, 'ram:SpecifiedTradeSettlementHeaderMonetarySummation');
  const total = num(text(summ, 'ram:DuePayableAmount')) ?? num(text(summ, 'ram:GrandTotalAmount'));
  const means = block(xml, 'ram:ApplicableHeaderTradeSettlement');
  return {
    source: 'facturx',
    supplierName: text(seller, 'ram:Name'),
    siren: sirenRaw ? checkSiren(sirenRaw).siren : '',
    vat: vat.trim(),
    country: text(block(seller, 'ram:PostalTradeAddress'), 'ram:CountryID') || 'FR',
    ibans: uniq(all(means, 'ram:IBANID').map(normalizeIban)),
    bic: text(means, 'ram:BICID'),
    emails: uniq([text(block(seller, 'ram:URIUniversalCommunication'), 'ram:URIID')].filter((e) => e.includes('@'))),
    number: text(doc, 'ram:ID'),
    date: ymd(text(block(doc, 'ram:IssueDateTime'), 'udt:DateTimeString')),
    dueDate: ymd(text(block(xml, 'ram:DueDateDateTime'), 'udt:DateTimeString')),
    total,
    currency: text(means, 'ram:InvoiceCurrencyCode') || 'EUR',
  };
}

/** UBL 2.1 (Peppol). */
export function parseUBL(xml: string): InvoiceData {
  const supplier = block(xml, 'cac:AccountingSupplierParty');
  const legal = block(supplier, 'cac:PartyLegalEntity');
  const companyId = text(legal, 'cbc:CompanyID');
  const means = block(xml, 'cac:PaymentMeans');
  return {
    source: 'ubl',
    supplierName: text(block(supplier, 'cac:PartyName'), 'cbc:Name') || text(legal, 'cbc:RegistrationName'),
    siren: /^\d{9}(\d{5})?$/.test(companyId.replace(/\s/g, '')) ? checkSiren(companyId).siren : '',
    vat: text(block(supplier, 'cac:PartyTaxScheme'), 'cbc:CompanyID'),
    country: text(block(supplier, 'cac:Country'), 'cbc:IdentificationCode') || 'FR',
    ibans: uniq(all(means, 'cbc:ID').filter((v) => /^[A-Z]{2}\d{2}/.test(v.replace(/\s/g, ''))).map(normalizeIban)),
    bic: text(block(means, 'cac:FinancialInstitutionBranch'), 'cbc:ID'),
    emails: uniq([text(supplier, 'cbc:ElectronicMail')].filter((e) => e.includes('@'))),
    number: (xml.match(/<cbc:ID>([^<]+)<\/cbc:ID>/) ?? [])[1] ?? '',
    date: ymd((xml.match(/<cbc:IssueDate>([^<]+)</) ?? [])[1] ?? ''),
    dueDate: ymd((xml.match(/<cbc:DueDate>([^<]+)</) ?? [])[1] ?? ''),
    total: num(text(block(xml, 'cac:LegalMonetaryTotal'), 'cbc:PayableAmount')),
    currency: (xml.match(/currencyID="([A-Z]{3})"/) ?? [])[1] ?? 'EUR',
  };
}

export function parseXml(xml: string): InvoiceData | null {
  if (xml.includes('CrossIndustryInvoice')) return parseCII(xml);
  if (/<(\w+:)?Invoice[\s>]/.test(xml) && xml.includes('oasis')) return parseUBL(xml);
  return null;
}

const MONTHS: Record<string, string> = { janvier: '01', février: '02', fevrier: '02', mars: '03', avril: '04', mai: '05', juin: '06', juillet: '07', août: '08', aout: '08', septembre: '09', octobre: '10', novembre: '11', décembre: '12', decembre: '12' };
const euroAmount = (s: string) => {
  // « 1 234,56 », « 1.234,56 », « 1234.56 »
  const clean = s.replace(/[\s  ]/g, '');
  const v = /,\d{2}$/.test(clean) ? clean.replace(/\./g, '').replace(',', '.') : clean.replace(/,/g, '');
  return num(v);
};

/** PDF non structuré : on cherche IBAN, SIREN/SIRET, montant, numéro et date dans le texte. */
export function parseText(raw: string, fileName = ''): InvoiceData {
  const t = raw.replace(/ /g, ' ');
  // IBAN : lettres pays + chiffres, éventuellement par blocs de 4 séparés d'espaces
  const ibans = uniq([...t.matchAll(/\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?)\b/g)]
    .map((m) => normalizeIban(m[1]!))
    .filter((i) => checkIban(i).valid || /^FR76/.test(i)));
  const sirenMatch = t.match(/\b(?:SIRET|SIREN|RCS[^0-9]{0,20})[^\d]{0,12}((?:\d[ .]?){9}(?:(?:\d[ .]?){5})?)/i);
  const siren = sirenMatch ? checkSiren(sirenMatch[1]!).siren : '';
  const vat = (t.match(/\b(FR[ ]?[0-9A-Z]{2}[ ]?\d{3}[ ]?\d{3}[ ]?\d{3})\b/) ?? [])[1]?.replace(/\s/g, '') ?? '';
  const totals = [...t.matchAll(/(?:net\s*à\s*payer|total\s*ttc|montant\s*ttc|total\s*à\s*payer|reste\s*à\s*payer|montant\s*total)[^\d-]{0,25}(-?\d[\d  .]*[.,]\d{2})/gi)]
    .map((m) => euroAmount(m[1]!)).filter((v): v is number => v !== null);
  const number = (t.match(/factur[e]?\s*(?:n[°o.]|num[ée]ro|#)\s*[:\s]*([A-Z0-9][\w\-/]{2,24})/i) ?? [])[1] ?? '';
  let date = '';
  const d1 = t.match(/\b(\d{2})[/.-](\d{2})[/.-](20\d{2})\b/);
  const d2 = t.match(/\b(\d{1,2})(?:er)?\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(20\d{2})\b/i);
  if (d1) date = `${d1[3]}-${d1[2]}-${d1[1]}`;
  else if (d2) date = `${d2[3]}-${MONTHS[d2[2]!.toLowerCase()]}-${d2[1]!.padStart(2, '0')}`;
  const emails = uniq((t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).map((e) => e.toLowerCase()));
  // Nom : ligne qui précède le SIRET, sinon première ligne significative
  const lines = t.split(/\n/).map((l) => l.trim()).filter((l) => l.length > 2);
  const idx = lines.findIndex((l) => /SIRE[NT]|RCS/i.test(l));
  const guess = (idx > 0 ? lines.slice(Math.max(0, idx - 3), idx) : lines.slice(0, 3))
    .find((l) => !/factur|date|client|page|^\d/i.test(l) && l.length < 60) ?? '';
  return {
    source: 'texte',
    supplierName: guess || fileName.replace(/\.pdf$/i, ''),
    siren, vat, country: siren || vat.startsWith('FR') ? 'FR' : '',
    ibans, bic: (t.match(/\bBIC\s*[:\s]\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/) ?? [])[1] ?? '',
    emails, number, date, dueDate: '',
    total: totals.length ? totals[totals.length - 1]! : null,
    currency: 'EUR',
  };
}
