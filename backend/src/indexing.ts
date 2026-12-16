import { embeddingBatchSize } from "../../supabase/functions/_shared/embedding-contract.ts";
import { RequestError } from "../../supabase/functions/wade/providers.ts";
import type { Database, Passage } from "./database.ts";
import type { Embed } from "./embedding.ts";

export async function extractPdf(data: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = pdfjs.getDocument({
    data, verbosity: pdfjs.VerbosityLevel.ERRORS, enableXfa: false, useSystemFonts: false, stopAtErrors: true,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > 100) throw new RequestError(400, "Use a PDF with 100 pages or fewer.");
    const chunks: Omit<Passage, "embedding">[] = [];
    let characters = 0;
    for (let page = 1; page <= pdf.numPages; page++) {
      const pdfPage = await pdf.getPage(page);
      const { items } = await pdfPage.getTextContent();
      const content = Array.from(items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ").trim());
      for (let offset = 0; offset < content.length; offset += 1400) {
        const body = content.slice(offset, offset + 1550).join("").trim();
        if (body) {
          characters += body.length;
          chunks.push({ page, body });
        }
        if (chunks.length > 180 || characters > 130000) {
          throw new RequestError(400, "This PDF contains too much text. Split it into smaller documents.");
        }
      }
      pdfPage.cleanup();
    }
    if (chunks.length === 0) throw new RequestError(400, "No selectable text found. Upload a text-based PDF.");
    return { pages: pdf.numPages, chunks };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, "This PDF could not be read. Check that it is a valid, unlocked PDF.");
  } finally {
    await loading.destroy();
  }
}

export async function indexNext(
  db: Pick<Database, "claim" | "document" | "finish" | "reserveEmbedding">,
  embed: Embed,
) {
  const job = await db.claim();
  if (!job) return "idle";
  try {
    if (job.attempts > 3) throw new RequestError(400, "PDF processing timed out. Choose Process PDF to try again.");
    const { pages, chunks } = await extractPdf(await db.document(job));
    const bytes = chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.body), 0);
    await db.reserveEmbedding(job.user_id, bytes);
    const passages: Passage[] = [];
    for (let offset = 0; offset < chunks.length; offset += embeddingBatchSize) {
      const batch = chunks.slice(offset, offset + embeddingBatchSize);
      const vectors = await embed(batch.map((chunk) => chunk.body));
      passages.push(...batch.map((chunk, index) => ({ ...chunk, embedding: vectors[index] })));
    }
    return await db.finish(job, pages, passages) ? "indexed" : "discarded";
  } catch (error) {
    const terminal = error instanceof RequestError && [400, 409].includes(error.status);
    const reason = error instanceof RequestError ? error.message : "PDF processing was interrupted. Try again.";
    await db.finish(job, 0, [], reason, !terminal, error instanceof RequestError && error.status === 429);
    return "failed";
  }
}
