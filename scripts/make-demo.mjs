// Génère les factures de démonstration (fictives) dans public/demo/.
// Scénario : « Atelier Opale », une petite entreprise de Wimereux, reçoit les factures de ses fournisseurs.
// Parmi elles : une arnaque au faux RIB, un compte partagé, un doublon et un montant anormal.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildCII } from './cii.mjs';

const OUT = new URL('../public/demo/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const IBAN_PORT = 'FR7030002005500000157845Z02';
const IBAN_MOULIN = 'FR3316006000105555123456789';
const IBAN_FRAUDE = 'LT503250024720948719';
const IBAN_ELEC = 'FR4610096000703123456789M15';

const port = { name: 'Imprimerie du Port', siren: '812345676', street: '4 quai Gambetta', zip: '62200', city: 'Boulogne-sur-Mer', email: 'compta@imprimerie-port.fr', vat: 'FR32812345676' };
const portFake = { ...port, email: 'compta@imprimerie-p0rt.com' };
const moulin = { name: 'Moulins de Flandre', siren: '794512368', street: '18 route de Cassel', zip: '59114', city: 'Steenvoorde', email: 'factures@moulins-flandre.fr' };
const nettoyage = { name: 'Nett\'Pro Services', siren: '887654321', street: '2 rue du Commerce', zip: '62100', city: 'Calais', email: 'nettpro.services@gmail.com' };

const buyer = 'Atelier Opale, 20 rue du Port, 62930 Wimereux';
const facturx = [
  ['01-imprimerie-port-janvier.pdf', { number: 'IP-2026-014', date: '2026-01-12', seller: port, iban: IBAN_PORT, lines: [{ name: 'Flyers A5 x 2000', qty: 1, price: 185 }] }],
  ['02-moulins-flandre-janvier.pdf', { number: 'MF-26-0102', date: '2026-01-20', seller: moulin, iban: IBAN_MOULIN, vatRate: 5.5, lines: [{ name: 'Farine T65 bio (sac 25 kg)', qty: 12, price: 31.5 }] }],
  ['03-imprimerie-port-fevrier.pdf', { number: 'IP-2026-041', date: '2026-02-09', seller: port, iban: IBAN_PORT, lines: [{ name: 'Cartes de visite x 500', qty: 1, price: 62 }, { name: 'Affiches A3 x 50', qty: 1, price: 95 }] }],
  ['04-moulins-flandre-fevrier.pdf', { number: 'MF-26-0218', date: '2026-02-17', seller: moulin, iban: IBAN_MOULIN, vatRate: 5.5, lines: [{ name: 'Farine T65 bio (sac 25 kg)', qty: 14, price: 31.5 }] }],
  ['05-imprimerie-port-mars.pdf', { number: 'IP-2026-077', date: '2026-03-10', seller: port, iban: IBAN_PORT, lines: [{ name: 'Flyers A5 x 2000', qty: 1, price: 185 }] }],
  ['06-moulins-flandre-mars.pdf', { number: 'MF-26-0331', date: '2026-03-16', seller: moulin, iban: IBAN_MOULIN, vatRate: 5.5, lines: [{ name: 'Farine T65 bio (sac 25 kg)', qty: 13, price: 31.5 }] }],
  // L'arnaque : même fournisseur, même présentation, mais nouveau compte en Lituanie et domaine e-mail imité
  ['07-imprimerie-port-avril.pdf', { number: 'IP-2026-102', date: '2026-04-08', seller: portFake, iban: IBAN_FRAUDE, lines: [{ name: 'Flyers A5 x 2000', qty: 1, price: 185 }, { name: 'Kakémono 80 x 200', qty: 1, price: 140 }] }],
  // Montant très au-dessus de l'habitude
  ['08-moulins-flandre-avril.pdf', { number: 'MF-26-0412', date: '2026-04-14', seller: moulin, iban: IBAN_MOULIN, vatRate: 5.5, lines: [{ name: 'Farine T65 bio (sac 25 kg)', qty: 60, price: 31.5 }] }],
  // Doublon : même numéro que la facture de mars, renvoyée « par erreur »
  ['09-moulins-flandre-relance.pdf', { number: 'MF-26-0331', date: '2026-04-20', seller: moulin, iban: IBAN_MOULIN, vatRate: 5.5, lines: [{ name: 'Farine T65 bio (sac 25 kg)', qty: 13, price: 31.5 }] }],
  // Entreprise au SIREN impossible qui encaisse sur le même compte que la fraude
  ['10-nettpro-services.pdf', { number: 'NP-0007', date: '2026-04-22', seller: nettoyage, iban: IBAN_FRAUDE, lines: [{ name: 'Nettoyage vitrine (forfait trimestre)', qty: 1, price: 390 }] }],
];

const money = (n) => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, ' ') + ' €';
const groups = (iban) => iban.replace(/(.{4})/g, '$1 ').trim();

async function drawInvoice(f, { attachXml }) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.13, 0.15, 0.2), soft = rgb(0.4, 0.43, 0.5);
  const t = (s, x, y, o = {}) => page.drawText(s, { x, y, size: o.size ?? 10, font: o.bold ? bold : font, color: o.color ?? ink });
  t(f.seller.name, 50, 780, { size: 16, bold: true });
  t(`${f.seller.street}, ${f.seller.zip} ${f.seller.city}`, 50, 762, { color: soft });
  if (f.seller.siren) t(`SIRET : ${f.seller.siren.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')} 00018`, 50, 748, { color: soft });
  t(f.seller.email, 50, 734, { color: soft });
  t('FACTURE', 420, 780, { size: 18, bold: true });
  t(`N° ${f.number}`, 420, 762);
  t(`Date : ${f.date.split('-').reverse().join('/')}`, 420, 748);
  t('Facturé à', 50, 690, { bold: true }); t(buyer, 50, 676);
  let y = 620;
  page.drawRectangle({ x: 50, y: y - 6, width: 495, height: 22, color: rgb(0.94, 0.95, 0.97) });
  t('Désignation', 58, y, { bold: true }); t('Qté', 360, y, { bold: true }); t('Prix HT', 410, y, { bold: true }); t('Total HT', 480, y, { bold: true });
  let ht = 0;
  for (const l of f.lines) {
    y -= 26; ht += l.qty * l.price;
    t(l.name, 58, y); t(String(l.qty), 362, y); t(money(l.price), 410, y); t(money(l.qty * l.price), 480, y);
  }
  const rate = f.vatRate ?? 20, tva = Math.round(ht * rate) / 100, ttc = Math.round((ht + tva) * 100) / 100;
  y -= 50;
  t('Total HT', 400, y); t(money(ht), 480, y);
  t(`TVA ${String(rate).replace('.', ',')} %`, 400, y - 16); t(money(tva), 480, y - 16);
  t('Total TTC', 400, y - 36, { bold: true }); t(money(ttc), 480, y - 36, { bold: true });
  t('Règlement par virement', 50, 200, { bold: true });
  t(`IBAN : ${groups(f.iban)}`, 50, 184);
  if (attachXml) t('Facture électronique Factur-X (données jointes au PDF)', 50, 60, { size: 8, color: soft });
  if (attachXml) await doc.attach(Buffer.from(buildCII({ ...f, buyer }), 'utf8'), 'factur-x.xml', { mimeType: 'text/xml', description: 'Factur-X' });
  return doc.save();
}

for (const [name, f] of facturx) writeFileSync(new URL(name, OUT), await drawInvoice(f, { attachXml: true }));

// Une facture PDF « classique », sans données Factur-X : Vigie la lit à partir du texte
const elec = { name: 'Électricité Côte d\'Opale', siren: '523498715', street: '12 rue de Calais', zip: '62930', city: 'Wimereux', email: 'contact@elec-opale.fr' };
writeFileSync(new URL('11-electricite-pdf-classique.pdf', OUT), await drawInvoice({ number: 'EO-2026-033', date: '2026-04-25', seller: elec, iban: IBAN_ELEC, lines: [{ name: 'Mise aux normes tableau électrique', qty: 1, price: 680 }] }, { attachXml: false }));

writeFileSync(new URL('index.json', OUT), JSON.stringify([...facturx.map(([n]) => n), '11-electricite-pdf-classique.pdf']));
console.log(`${facturx.length + 1} factures de démonstration créées`);
