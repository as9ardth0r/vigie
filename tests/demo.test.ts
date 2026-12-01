// Scénario complet sur les vraies factures de démonstration (PDF générés par scripts/make-demo.mjs).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseXml, parseText, type InvoiceData } from '../src/extract';
import { analyzeAll, type StoredInvoice } from '../src/analyze';

const dir = new URL('../public/demo/', import.meta.url);
const files: string[] = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));

async function read(name: string): Promise<InvoiceData> {
  const bytes = new Uint8Array(readFileSync(new URL(name, dir)));
  const pdf = await PDFDocument.load(bytes);
  const ef = pdf.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const arr = ef?.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (arr) {
    const spec = arr.lookup(1) as PDFDict;
    const stream = spec.lookupMaybe(PDFName.of('EF'), PDFDict)!.lookupMaybe(PDFName.of('F'), PDFRawStream)!;
    return parseXml(new TextDecoder().decode(decodePDFRawStream(stream).decode()))!;
  }
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const page = await doc.getPage(1);
  const lines: string[] = []; let y: number | null = null, cur = '';
  for (const it of (await page.getTextContent()).items as { str: string; transform: number[] }[]) {
    if (y !== null && Math.abs(it.transform[5]! - y) > 3) { lines.push(cur); cur = ''; }
    cur += (cur ? ' ' : '') + it.str; y = it.transform[5]!;
  }
  lines.push(cur);
  return parseText(lines.join('\n'), name);
}

describe('scénario de démonstration', async () => {
  const invoices: StoredInvoice[] = await Promise.all(files.map(async (f, i) => ({ id: f, fileName: f, addedAt: new Date(2026, 4, 1, 0, i).toISOString(), data: await read(f) })));
  const { verdicts, profiles } = analyzeAll(invoices, { trustedIbans: {}, dismissed: {} });
  const v = (f: string) => verdicts.get(f)!;
  const codes = (f: string) => v(f).alerts.map((a) => a.code);

  it('lit les 11 factures, dont la facture PDF sans Factur-X', () => {
    expect(invoices).toHaveLength(11);
    const elec = invoices.find((i) => i.id.startsWith('11'))!.data;
    expect(elec).toMatchObject({ source: 'texte', siren: '523498715', number: 'EO-2026-033', date: '2026-04-25', total: 816 });
    expect(elec.ibans).toEqual(['FR4610096000703123456789M15']);
  });
  it('les factures habituelles passent', () => {
    for (const f of ['03-imprimerie-port-fevrier.pdf', '05-imprimerie-port-mars.pdf', '06-moulins-flandre-mars.pdf']) expect(v(f).level).toBe('ok');
  });
  it('démasque le faux RIB de l\'imprimerie', () => {
    const f = '07-imprimerie-port-avril.pdf';
    expect(v(f).level).toBe('danger');
    expect(codes(f)).toEqual(expect.arrayContaining(['iban_changed', 'iban_foreign', 'email_changed']));
  });
  it('signale le montant anormal, le doublon et la fausse entreprise', () => {
    expect(codes('08-moulins-flandre-avril.pdf')).toContain('amount_unusual');
    expect(codes('09-moulins-flandre-relance.pdf')).toContain('duplicate');
    expect(codes('10-nettpro-services.pdf')).toEqual(expect.arrayContaining(['siren_invalid', 'iban_shared']));
  });
  it('construit 4 fiches fournisseurs', () => {
    expect(profiles.size).toBe(4);
  });
});
