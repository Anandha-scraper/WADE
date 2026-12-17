"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Upload } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Badge, Button, Dialog, Empty, SearchField } from "@/components/ui";
import { indexPdf } from "@/services/pdf";
import { formatSize, useWorkspace, workspace } from "@/services/workspace";
import type { Material, MaterialStatus } from "@/services/workspace-types";
import { PageHeading } from "./structure";
import css from "@/styles/features/library.module.css";
import ui from "@/styles/ui/primitives.module.css";

const statuses: MaterialStatus[] = ["Ready", "Processing", "Queued", "Uploading", "Failed"];

export function DocumentsRoute() {
  const search = useSearchParams();
  const subject = search.get("subject") ?? undefined;
  const fileId = search.get("file") ?? undefined;
  const upload = search.get("upload") === "1";
  const page = Math.max(1, Math.min(100, Number(search.get("page")) || 1));
  return <Documents key={JSON.stringify([subject, fileId, upload, page])} subject={subject} fileId={fileId} upload={upload} page={page} />;
}

function DocumentDetail({ file, page, close, replace, serverIndex }: {
  file: Material; page: number; close: () => void; replace: () => void; serverIndex?: boolean;
}) {
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [url, setUrl] = useState("");
  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try { await operation(); }
    catch (failure) { setMessage(failure instanceof Error ? failure.message : "Could not complete the document action."); }
    finally { setBusy(false); }
  }
  const remove = () => run(async () => { await workspace.mutate("file_delete", { id: file.id }); close(); });
  return (
    <Dialog title={removing ? "Remove document?" : file.name} onClose={close}>
      <div className={ui.form}>
        {removing ? <p>Remove <strong>{file.name}</strong> from your workspace? Its saved citations will be marked unavailable.</p>
          : <>
            <p><Badge tone={file.status === "Ready" ? "success" : file.status === "Failed" ? "failure" : "warning"}>{file.status}</Badge> · {formatSize(file.size)}{file.pages ? ` · ${file.pages} pages` : ""}</p>
            {file.error && <p role="status" className={ui.error}>{file.error}</p>}
            {url && <a className={ui.textButton} href={url + "#page=" + page} target="_blank" rel="noreferrer">Open private PDF in a new tab</a>}
            {file.status === "Processing" && <p>If processing was interrupted, resume it here.</p>}
          </>}
        {message && <p role="alert">{message}</p>}
        <div className={ui.formActions}>
          {removing ? <><Button onClick={() => setRemoving(false)}>Cancel</Button><Button variant="danger" onClick={remove} disabled={busy}>Remove PDF</Button></>
            : <>
              <Button variant="danger" onClick={() => setRemoving(true)}>Remove PDF</Button>
              {file.status !== "Uploading" && <Button disabled={busy} onClick={() => run(async () => setUrl(await workspace.fileUrl(file.id)))}>Get PDF link</Button>}
              {["Failed", "Processing"].includes(file.status) && <Button disabled={busy} onClick={() => run(() => serverIndex ? workspace.mutate("file_process", { id: file.id }) : indexPdf(file.id))}>{busy ? "Working…" : "Process PDF"}</Button>}
              {(file.status === "Ready") && <Button onClick={replace}>Replace PDF</Button>}
            </>}
        </div>
      </div>
    </Dialog>
  );
}

export function Documents({ subject, fileId, upload, page }: { subject?: string; fileId?: string; upload: boolean; page: number }) {
  const { subjects, materials, limits, serverIndex } = useWorkspace();
  const [filter, setFilter] = useState(subject ?? "");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState(fileId ?? "");
  const [uploading, setUploading] = useState(upload);
  const [drag, setDrag] = useState(false);
  const [providedFile, setProvidedFile] = useState<File | null>(null);
  const [replacementId, setReplacementId] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = materials.filter((item) =>
    (!filter || item.subjectId === filter) && (!status || item.status === status) &&
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const inspected = materials.find((item) => item.id === detail);
  const replacing = materials.find((item) => item.id === replacementId);

  function openUpload(file: File | null = null, replacement?: Material) {
    setError("");
    setProvidedFile(file);
    setReplacementId(replacement?.id ?? "");
    setUploading(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const values = new FormData(event.currentTarget);
    const chosen = fileInput.current?.files?.[0] ?? providedFile;
    const subjectId = String(values.get("subject") ?? "");
    if (!chosen || !/\.pdf$/i.test(chosen.name)) return setError("Choose a PDF file.");
    if (chosen.size > limits.fileBytes) return setError(`Choose a PDF that is ${formatSize(limits.fileBytes)} or smaller.`);
    setReading(true);
    try {
      const { id, serverIndex: queued } = await workspace.upload(chosen, subjectId, replacementId || undefined);
      setFilter(subjectId);
      setStatus("");
      setQuery("");
      setUploading(false);
      setProvidedFile(null);
      setFeedback(queued ? `${chosen.name} uploaded for processing.` : `${chosen.name} uploaded. Extracting text…`);
      if (!queued) {
        void indexPdf(id, chosen).then(() => setFeedback(`${chosen.name} is ready.`),
          (failure: Error) => setFeedback(failure.message));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The upload failed.");
    } finally {
      setReading(false);
    }
  }

  return (
    <div className={css.page}>
      <PageHeading label="Materials / Documents" title={<>Your source <em>library.</em></>} description="Organize PDFs and follow each document’s processing status."
        action={<Button onClick={() => openUpload()} variant="primary"><Upload /> Upload PDF</Button>} />
      <div className={`${css.drop} ${drag ? css.drag : ""}`}
        onDragOver={(event) => { event.preventDefault(); setDrag(true); }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrag(false);
        }}
        onDrop={(event) => { event.preventDefault(); setDrag(false); if (event.dataTransfer.files.length) openUpload(event.dataTransfer.files[0]); }}>
        <Upload /><h2>Drop a text-based PDF here</h2><p>Up to {formatSize(limits.fileBytes)}. PDFs are stored privately.</p>
        <Button onClick={() => openUpload()}>Browse files</Button>
      </div>
      {feedback && <p className={css.feedback} role="status">{feedback}</p>}
      <div className={css.toolbar}>
        <SearchField label="Search documents" value={query} onChange={setQuery} />
        <select className={ui.control} aria-label="Filter by vault" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">All vaults</option>{subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={ui.control} aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
        </select>
      </div>
      {shown.length ? <div className={css.tableWrap}>
        <table className={css.table} aria-label="Documents">
          <thead><tr>{["Document", "Vault", "Size", "Pages", "Status", "Actions"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{shown.map((file) => <tr key={file.id}>
            <td className={css.fileName}><strong>{file.name}</strong><small>PDF</small></td>
            <td data-label="Vault">{subjects.find((item) => item.id === file.subjectId)?.name ?? "Unavailable"}</td>
            <td data-label="Size">{formatSize(file.size)}</td><td data-label="Pages">{file.pages ?? "—"}</td>
            <td data-label="Status"><Badge tone={file.status === "Ready" ? "success" : file.status === "Failed" ? "failure" : "warning"}>{file.status}</Badge></td>
            <td><button className={ui.textButton} type="button" aria-label={`View ${file.name}`} onClick={() => setDetail(file.id)}>{file.status === "Ready" ? "Open" : "Details"}</button></td>
          </tr>)}</tbody>
        </table></div>
        : <Empty title="No documents found" detail="Try a different search or clear your filters." />}
      {inspected && <DocumentDetail key={inspected.id} serverIndex={serverIndex} file={inspected} page={page} close={() => setDetail("")} replace={() => { setDetail(""); openUpload(null, inspected); }} />}
      {uploading && <Dialog title={replacing ? "Replace PDF" : "Add a PDF"} onClose={() => { if (!reading) setUploading(false); }}>
        {subjects.length ? <form className={ui.form} onSubmit={submit}>
          <label className={ui.field}>Vault
            <select className={ui.control} name="subject" defaultValue={replacing?.subjectId || filter || subjects[0].id}>
              {subjects.filter((item) => !replacing || item.id === replacing.subjectId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className={ui.field}>Choose a PDF<input className={ui.control} type="file" ref={fileInput} accept=".pdf,application/pdf" /></label>
          {providedFile && <p><FileText /> {providedFile.name}</p>}
          {replacing && <p>Replacing <strong>{replacing.name}</strong> makes citations to the old PDF unavailable.</p>}
          <p className={css.formHelp}>Use a text-based PDF with at most 100 pages. Keep this tab open while WADE extracts the text.</p>
          {error && <p role="alert" className={ui.error}>{error}</p>}
          <div className={ui.formActions}><Button onClick={() => setUploading(false)} disabled={reading}>Cancel</Button><Button variant="primary" type="submit" disabled={reading}>{reading ? "Reading PDF…" : replacing ? "Replace PDF" : "Add PDF"}</Button></div>
        </form> : <Empty title="Create a vault first" detail="A PDF needs a vault to appear in the library."><Link href="/vaults" className={ui.textButton}>Go to vaults</Link></Empty>}
      </Dialog>}
    </div>
  );
}
