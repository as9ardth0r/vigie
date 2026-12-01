// Lecture des fichiers dans le navigateur : rien n'est envoyé sur Internet.
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { parseText, parseXml, type InvoiceData } from './extract';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Fichier XML embarqué dans un PDF Factur-X / ZUGFeRD / Order-X. */
async function embeddedXml(bytes: Uint8Array): Promise<string | null> {
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    const names = pdf.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
    const embedded = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
    if (!embedded) return null;
    const specs: PDFDict[] = [];
    const walk = (node: PDFDict) => {
      const arr = node.lookupMaybe(PDFName.of('Names'), PDFArray);
      if (arr) for (let i = 1; i < arr.size(); i += 2) { const s = arr.lookup(i); if (s instanceof PDFDict) specs.push(s); }
      const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kids) for (let i = 0; i < kids.size(); i++) { const k = kids.lookup(i); if (k instanceof PDFDict) walk(k); }
    };
    walk(embedded);
    for (const spec of specs) {
      const ef = spec.lookupMaybe(PDFName.of('EF'), PDFDict);
      const stream = ef?.lookup(PDFName.of('F'));
      if (!(stream instanceof PDFRawStream)) continue;
      const xml = new TextDecoder().decode(decodePDFRawStream(stream).decode());
      if (/CrossIndustryInvoice|<(\w+:)?Invoice[\s>]/.test(xml)) return xml;
    }
  } catch { /* PDF illisible par pdf-lib : on tentera le texte */ }
  return null;
}

/** Texte brut d'un PDF, ligne par ligne. */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 6); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let lastY: number | null = null, line = '';
    for (const item of content.items as { str: string; transform: number[] }[]) {
      const y = Math.round(item.transform[5]!);
      if (lastY !== null && Math.abs(y - lastY) > 3) { out.push(line); line = ''; }
      line += (line && !line.endsWith(' ') ? ' ' : '') + item.str;
      lastY = y;
    }
    out.push(line);
  }
  await task.destroy();
  return out.join('\n');
}

export async function readInvoiceFile(file: File): Promise<InvoiceData> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xml$/i.test(file.name) || file.type.includes('xml')) {
    const d = parseXml(new TextDecoder().decode(bytes));
    if (!d) throw new Error('XML non reconnu (ni Factur-X/CII, ni UBL)');
    return d;
  }
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('Ce fichier n\'est ni un PDF ni un XML de facture');
  const xml = await embeddedXml(bytes);
  if (xml) { const d = parseXml(xml); if (d) return d; }
  const text = await pdfText(bytes);
  if (text.replace(/\s/g, '').length < 20) throw new Error('PDF scanné sans texte : Vigie ne peut pas encore lire les images');
  return parseText(text, file.name);
}
