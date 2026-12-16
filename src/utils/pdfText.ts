/**
 * Text of a PDF drawing, for the callout reader.
 *
 * Reads the PDF's own text layer in the browser; the file is not sent anywhere.
 * A scanned drawing has no text layer and returns an empty string, which the
 * caller treats as "nothing to read" rather than "no threads".
 *
 * pdf.js is loaded on first use so the main bundle does not carry it.
 */
export async function extractPdfText(data: ArrayBuffer, maxPages = 20): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), isEvalSupported: false }).promise;
  const pages = Math.min(doc.numPages, maxPages);
  const parts: string[] = [];
  for (let p = 1; p <= pages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    // Items arrive in drawing order, not reading order: join with spaces so a
    // callout written as separate runs ("2X", "M4") stays one string.
    parts.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await doc.destroy();
  return parts.join('\n');
}
