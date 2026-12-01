# Vigie — le garde du corps de vos factures

Vigie repère, **avant le virement**, les factures fournisseurs qui sentent l'arnaque :

- **faux RIB** : un fournisseur habituel qui change soudain d'IBAN, un compte ouvert à l'étranger, le même IBAN utilisé par deux entreprises différentes ;
- **identité douteuse** : SIREN impossible (clé de Luhn), IBAN invalide (mod 97), nom qui change, e-mail venant d'un domaine sosie (`imprimerie-p0rt.com`) ;
- **erreurs coûteuses** : doublons, quasi-doublons, montants très au-dessus des habitudes.

Pour chaque fournisseur, Vigie construit une empreinte (IBAN de confiance, SIREN, domaines e-mail, fourchette de montants) en rejouant l'historique dans l'ordre chronologique. Une facture suspecte n'apprend rien au profil : un nouvel IBAN n'y entre qu'après une vérification par téléphone que vous enregistrez.

**Tout se passe dans le navigateur.** Les factures sont lues sur place (pdf.js, pdf-lib) et gardées dans IndexedDB. Aucun serveur, aucun compte, aucun envoi.

## Formats lus

| Format | Méthode | Fiabilité |
|---|---|---|
| PDF Factur-X / ZUGFeRD | XML CII embarqué | données structurées |
| XML CII ou UBL | lecture directe | données structurées |
| PDF classique | texte extrait + heuristiques | à contrôler |
| PDF scanné | non pris en charge (pas d'OCR pour l'instant) | — |

## Démo

Le bouton « Essayer avec 11 factures d'exemple » (ou l'URL `/?demo`) charge le dossier fictif d'Atelier Opale, à Wimereux : trois fournisseurs réguliers, et cachées dedans une fausse facture d'imprimerie avec un IBAN lituanien, une entreprise au SIREN impossible, un doublon et une commande anormalement grosse.

## Développement

```bash
npm install
npm run dev          # http://localhost:5173
npx vitest run       # 17 tests (moteur + vraies factures de démo)
node scripts/make-demo.mjs   # régénère public/demo/
npm run build        # → dist/
```

## Mise en ligne (Cloudflare)

```bash
npm run build
npx wrangler deploy
```

Stack : Vite, TypeScript strict, pdf.js (chargé à la demande), pdf-lib, IndexedDB. Aucune dépendance serveur.
