"use client";

import { workspace } from "./workspace";

const jobs = new Map<string, Promise<void>>();

async function extract(data: ArrayBuffer) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  const loading = pdfjs.getDocument({ data, enableXfa: false });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > 100) throw new Error("Use a PDF with 100 pages or fewer.");
    const chunks: { page: number; body: string }[] = [];
    let chars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      const content = items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ").trim();
      for (let offset = 0; offset < content.length; offset += 1400) {
        const body = content.slice(offset, offset + 1550).trim();
        if (body) { chunks.push({ page: pageNumber, body }); chars += body.length; }
        if (chunks.length > 180 || chars > 130000) throw new Error("This PDF contains too much text. Split it into smaller documents.");
      }
      page.cleanup();
    }
    if (!chunks.length) throw new Error("No selectable text found. Upload a text-based PDF.");
    return { pages: pdf.numPages, chunks };
  } finally { await loading.destroy(); }
}

export function indexPdf(id: string, file?: File) {
  const active = jobs.get(id);
  if (active) return active;
  const job = (async () => {
    try {
      const bytes = file ? await file.arrayBuffer() : await fetch(await workspace.fileUrl(id)).then((response) => {
        if (!response.ok) throw new Error("Could not download this PDF. Try again.");
        return response.arrayBuffer();
      });
      await workspace.mutate("file_index", { id, ...await extract(bytes) });
    } catch (error) {
      try { await workspace.mutate("file_failed", { id, error: error instanceof Error ? error.message : "PDF processing failed." }); }
      catch { /* The processing state can be resumed after a connection failure. */ }
      throw error;
    } finally { jobs.delete(id); }
  })();
  jobs.set(id, job);
  return job;
}
