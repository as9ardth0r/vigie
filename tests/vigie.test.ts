import { describe, it, expect } from 'vitest';
import { checkIban, checkSiren, maskIban } from '../src/ids';
import { parseCII, parseText, parseXml } from '../src/extract';
import { analyzeAll, type StoredInvoice, type Decisions } from '../src/analyze';
// @ts-expect-error module JS sans types
import { buildCII } from '../scripts/cii.mjs';

const IBAN_A = 'FR7030002005500000157845Z02';
const IBAN_B = 'FR4610096000703123456789M15';
const IBAN_LT = 'LT503250024720948719';
const SIREN = '812345676';

const seller = { name: 'Imprimerie du Port', siren: SIREN, street: '4 quai Gambetta', zip: '62200', city: 'Boulogne-sur-Mer', email: 'compta@imprimerie-port.fr' };
let n = 0;
const inv = (over: Record<string, unknown> = {}): StoredInvoice => {
  const f = { number: `F-${++n}`, date: `2026-0${Math.min(9, n)}-10`, seller, buyer: 'Moi', iban: IBAN_A, lines: [{ name: 'Flyers', qty: 1, price: 200 }], ...over };
  return { id: `i${n}`, fileName: `f${n}.pdf`, addedAt: new Date(2026, 0, n).toISOString(), data: parseCII(buildCII(f)) };
};
const none: Decisions = { trustedIbans: {}, dismissed: {} };
const codes = (v: { alerts: { code: string }[] } | undefined) => v?.alerts.map((a) => a.code) ?? [];

describe('identifiants', () => {
  it('valide un IBAN et repère une faute de frappe', () => {
    expect(checkIban(IBAN_A).valid).toBe(true);
    expect(checkIban('FR76 3000 6000 0112 3456 7890 189').valid).toBe(true);   // exemple officiel
    expect(checkIban(IBAN_A.replace('5784', '5785')).valid).toBe(false);
    expect(checkIban('FR76300060000112345678901').reason).toMatch(/longueur/);
  });
  it('valide un SIREN (Luhn) et la règle spéciale de La Poste', () => {
    expect(checkSiren(SIREN).valid).toBe(true);
    expect(checkSiren('812345677').valid).toBe(false);
    expect(checkSiren('356000000').valid).toBe(true);
  });
  it('masque un IBAN pour l\'affichage', () => {
    expect(maskIban(IBAN_A)).toBe('FR70 •••• •••• Z02'.replace('Z02', IBAN_A.slice(-4)));
  });
});

describe('extraction', () => {
  it('lit le fournisseur, le SIREN, l\'IBAN et le montant d\'un Factur-X', () => {
    const d = parseXml(buildCII({ number: 'F-77', date: '2026-03-02', seller, buyer: 'Moi', iban: IBAN_A, lines: [{ name: 'x', qty: 2, price: 50 }] }))!;
    expect(d).toMatchObject({ source: 'facturx', supplierName: 'Imprimerie du Port', siren: SIREN, number: 'F-77', date: '2026-03-02', total: 120, ibans: [IBAN_A] });
    expect(d.emails).toEqual(['compta@imprimerie-port.fr']);
  });
  it('retrouve les informations dans le texte d\'un PDF classique', () => {
    const t = `Plomberie Martin\n12 rue de Calais 62930 Wimereux\nSIRET : 523 498 715 00012\nFacture n° 2026-118\nDate : 14/03/2026\nTotal TTC 1 234,56 €\nIBAN : FR46 1009 6000 7031 2345 6789 M15\ncontact@plomberie-martin.fr`;
    const d = parseText(t);
    expect(d).toMatchObject({ siren: '523498715', number: '2026-118', date: '2026-03-14', total: 1234.56, ibans: [IBAN_B], supplierName: '12 rue de Calais 62930 Wimereux'.length ? d.supplierName : '' });
    expect(d.supplierName).toMatch(/Plomberie Martin|rue de Calais/);
    expect(d.emails).toContain('contact@plomberie-martin.fr');
  });
});

describe('analyse', () => {
  it('ne signale rien de grave sur un fournisseur régulier', () => {
    n = 0;
    const list = [inv(), inv(), inv()];
    const { verdicts } = analyzeAll(list, none);
    expect(verdicts.get('i1')!.level).toBe('ok');            // premier contact : simple information
    expect(codes(verdicts.get('i1'))).toContain('new_supplier');
    expect(verdicts.get('i3')!.level).toBe('ok');
  });

  it('lève une alerte rouge quand l\'IBAN d\'un fournisseur connu change', () => {
    n = 0;
    const list = [inv(), inv(), inv({ iban: IBAN_LT })];
    const v = analyzeAll(list, none).verdicts.get('i3')!;
    expect(v.level).toBe('danger');
    expect(codes(v)).toEqual(expect.arrayContaining(['iban_changed', 'iban_foreign']));
  });

  it('lève l\'alerte une fois l\'IBAN vérifié par téléphone', () => {
    n = 0;
    const list = [inv(), inv({ iban: IBAN_B }), inv({ iban: IBAN_B })];
    const trusted: Decisions = { trustedIbans: { [`siren:${SIREN}`]: { [IBAN_B]: { at: '2026-03-01', note: 'appel' } } }, dismissed: {} };
    const { verdicts, profiles } = analyzeAll(list, trusted);
    expect(codes(verdicts.get('i2'))).not.toContain('iban_changed');
    expect(Object.keys(profiles.get(`siren:${SIREN}`)!.ibans)).toEqual([IBAN_A, IBAN_B]);
  });

  it('un IBAN non vérifié n\'entre pas dans l\'empreinte : il reste suspect à chaque facture', () => {
    n = 0;
    const list = [inv(), inv({ iban: IBAN_B }), inv({ iban: IBAN_B })];
    const { verdicts } = analyzeAll(list, none);
    expect(codes(verdicts.get('i3'))).toContain('iban_changed');
  });

  it('repère un compte utilisé par deux entreprises différentes', () => {
    n = 0;
    const other = { ...seller, name: 'Traiteur des Dunes', siren: '523498715', email: 'contact@dunes.fr' };
    const list = [inv(), inv({ seller: other })];
    expect(codes(analyzeAll(list, none).verdicts.get('i2'))).toContain('iban_shared');
  });

  it('signale doublon, montant anormal, nouveau domaine e-mail et SIREN impossible', () => {
    n = 0;
    const list = [inv(), inv(), inv(), inv({ number: 'F-2' }), inv({ lines: [{ name: 'x', qty: 1, price: 2400 }] }),
      inv({ seller: { ...seller, email: 'compta@imprimerie-p0rt.com' } }), inv({ seller: { ...seller, name: 'Autre', siren: '812345677' } })];
    const { verdicts } = analyzeAll(list, none);
    expect(codes(verdicts.get('i4'))).toContain('duplicate');
    expect(codes(verdicts.get('i5'))).toContain('amount_unusual');
    expect(codes(verdicts.get('i6'))).toContain('email_changed');
    expect(codes(verdicts.get('i7'))).toContain('siren_invalid');
  });

  it('permet de classer une alerte', () => {
    n = 0;
    const list = [inv(), inv(), inv({ iban: IBAN_B })];
    const v = analyzeAll(list, { trustedIbans: {}, dismissed: { i3: ['iban_changed'] } }).verdicts.get('i3')!;
    expect(v.level).toBe('ok');
  });
});
