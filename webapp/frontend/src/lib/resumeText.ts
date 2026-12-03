import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
GlobalWorkerOptions.workerSrc = workerUrl;

export async function extractResume(file: File): Promise<string> {
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a non-empty résumé under 10 MB.");
  if (/\.txt$/i.test(file.name)) return (await file.text()).slice(0, 60000);
  if (!/\.pdf$/i.test(file.name)) throw new Error("Choose a PDF or TXT file, or paste your résumé.");
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, enableXfa: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 30) throw new Error("Choose a résumé with no more than 30 pages.");
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const text = await page.getTextContent();
      pages.push(text.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join(""));
      page.cleanup();
    }
    const content = pages.join("\n").trim().slice(0, 60000);
    if (content.length < 80) throw new Error("This PDF has little or no selectable text. Paste the text or export a text-based PDF.");
    return content;
  } finally { await task.destroy(); }
}
