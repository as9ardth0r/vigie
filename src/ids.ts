// Identifiants bancaires et d'entreprise : IBAN (ISO 13616), SIREN/SIRET (algorithme de Luhn).

const IBAN_LENGTHS: Record<string, number> = {
  FR: 27, MC: 27, BE: 16, LU: 20, CH: 21, DE: 22, ES: 24, IT: 27, PT: 25, NL: 18, GB: 22, IE: 22, AT: 20,
  LT: 20, LV: 21, EE: 20, PL: 28, CZ: 24, SK: 24, HU: 28, RO: 24, BG: 22, GR: 27, CY: 28, MT: 31, SI: 19,
  HR: 21, DK: 18, SE: 24, FI: 18, NO: 15, IS: 26, LI: 21, MA: 28, TN: 24, DZ: 26, TR: 26, AE: 23,
};

export const COUNTRY_NAMES: Record<string, string> = {
  FR: 'France', MC: 'Monaco', BE: 'Belgique', LU: 'Luxembourg', CH: 'Suisse', DE: 'Allemagne', ES: 'Espagne',
  IT: 'Italie', PT: 'Portugal', NL: 'Pays-Bas', GB: 'Royaume-Uni', IE: 'Irlande', AT: 'Autriche', LT: 'Lituanie',
  LV: 'Lettonie', EE: 'Estonie', PL: 'Pologne', CZ: 'Tchéquie', SK: 'Slovaquie', HU: 'Hongrie', RO: 'Roumanie',
  BG: 'Bulgarie', GR: 'Grèce', CY: 'Chypre', MT: 'Malte', SI: 'Slovénie', HR: 'Croatie', DK: 'Danemark',
  SE: 'Suède', FI: 'Finlande', NO: 'Norvège', IS: 'Islande', LI: 'Liechtenstein', MA: 'Maroc', TN: 'Tunisie',
  DZ: 'Algérie', TR: 'Turquie', AE: 'Émirats arabes unis',
};

export const normalizeIban = (s: string) => s.replace(/[\s.-]/g, '').toUpperCase();

/** Contrôle complet d'un IBAN : longueur du pays + clé modulo 97. */
export function checkIban(raw: string): { valid: boolean; iban: string; country: string; reason?: string } {
  const iban = normalizeIban(raw);
  const country = iban.slice(0, 2);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return { valid: false, iban, country, reason: 'format incorrect' };
  const expected = IBAN_LENGTHS[country];
  if (expected && iban.length !== expected) return { valid: false, iban, country, reason: `longueur ${iban.length} au lieu de ${expected}` };
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const v = ch >= 'A' ? (ch.charCodeAt(0) - 55).toString() : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1 ? { valid: true, iban, country } : { valid: false, iban, country, reason: 'clé de contrôle fausse' };
}

export const formatIban = (iban: string) => normalizeIban(iban).replace(/(.{4})/g, '$1 ').trim();

/** Masque partiel pour l'affichage en liste : FR76 •••• •••• 1234 */
export const maskIban = (iban: string) => {
  const n = normalizeIban(iban);
  return `${n.slice(0, 4)} •••• •••• ${n.slice(-4)}`;
};

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** SIREN (9 chiffres) ou SIRET (14 chiffres) valide ? La Poste (356 000 000) suit une règle à part. */
export function checkSiren(raw: string): { valid: boolean; siren: string; siret?: string } {
  const n = raw.replace(/\D/g, '');
  if (n.length === 9) return { valid: luhn(n) || n === '356000000', siren: n };
  if (n.length === 14) {
    const siren = n.slice(0, 9);
    const ok = siren === '356000000' ? n.split('').reduce((s, d) => s + Number(d), 0) % 5 === 0 : luhn(n);
    return { valid: ok && (luhn(siren) || siren === '356000000'), siren, siret: n };
  }
  return { valid: false, siren: n };
}

export const formatSiren = (s: string) => s.replace(/\D/g, '').replace(/^(\d{3})(\d{3})(\d{3})(\d*)$/, (_, a, b, c, d) => `${a} ${b} ${c}${d ? ' ' + d : ''}`);
