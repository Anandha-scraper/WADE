"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Upload } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Badge, Button, Dialog, Empty, SearchField } from "@/components/ui";
import { lessons } from "@/mocks/fixtures";
import { formatSize, limits, useWorkspace, workspace } from "@/services/workspace";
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
  return <Documents key={JSON.stringify([subject, fileId, upload])} subject={subject} fileId={fileId} upload={upload} />;
}

function DocumentDetail({ file, close, replace }: { file: Material; close: () => void; replace: () => void }) {
  const [removing, setRemoving] = useState(false);
  const excerpts = lessons.flatMap((lesson) => lesson.answer.sources).filter((source) => source.materialId === file.id);
  const retry = () => workspace.update((state) => ({
    ...state,
    materials: state.materials.map((item) => item.id === file.id ? { ...item, status: "Processing", error: undefined, demoUploadStarted: Date.now() } : item),
  }));
  function remove() {
    workspace.update((state) => ({ ...state, materials: state.materials.filter((item) => item.id !== file.id) }));
    close();
  }
  return (
    <Dialog title={removing ? "Remove document?" : file.name} onClose={close}>
      <div className={ui.form}>
        {removing ? <p>Remove <strong>{file.name}</strong> from this demo? Its saved citations will be marked unavailable.</p>
          : <>
            <p><Badge tone={file.status === "Ready" ? "success" : file.status === "Failed" ? "failure" : "warning"}>{file.status}</Badge> · {formatSize(file.size)}{file.pages ? ` · ${file.pages} pages` : ""}</p>
            {file.error && <p role="status" className={ui.error}>{file.error}</p>}
            {file.status === "Ready" && excerpts.length > 0 && <section aria-label="Sample excerpts">{excerpts.map((excerpt) =>
              <blockquote key={excerpt.id} className={css.excerpt}><strong>Page {excerpt.page} · {excerpt.heading}</strong><p>{excerpt.excerpt}</p></blockquote>)}</section>}
            {file.status === "Ready" && excerpts.length === 0 && <p className={ui.muted}>This record has no sample excerpts. The demo stores file metadata only.</p>}
            {file.status === "Processing" && !file.demoUploadStarted && <p className={ui.muted}>This sample represents a document waiting to finish processing.</p>}
          </>}
        <div className={ui.formActions}>
          {removing ? <><Button onClick={() => setRemoving(false)}>Cancel</Button><Button variant="danger" onClick={remove}>Remove PDF</Button></>
            : <>
              <Button variant="danger" onClick={() => setRemoving(true)}>Remove PDF</Button>
              {file.status === "Processing" && !file.demoUploadStarted && <Button onClick={retry}>Finish sample processing</Button>}
              {(file.status === "Ready" || file.status === "Failed") && <Button onClick={replace}>Replace PDF</Button>}
            </>}
        </div>
      </div>
    </Dialog>
  );
}

export function Documents({ subject, fileId, upload }: { subject?: string; fileId?: string; upload: boolean }) {
  const { subjects, materials } = useWorkspace();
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
    if (chosen.size > limits.fileBytes) return setError("Choose a PDF that is 5 MB or smaller.");
    setReading(true);
    try {
      const signature = await chosen.slice(0, 1024).text();
      if (!signature.includes("%PDF-")) return setError("This file does not have a readable PDF signature.");
      const current = workspace.getSnapshot();
      if (!current.subjects.some((item) => item.id === subjectId)) return setError("Choose an existing subject.");
      if (replacementId && !current.materials.some((item) => item.id === replacementId)) return setError("The original document is no longer available. Add a new PDF instead.");
      if (current.materials.filter((item) => item.status !== "Failed" && item.id !== replacementId).length >= limits.files) return setError("The demo allows 10 active PDFs. Remove a document first.");
      const record: Material = {
        id: crypto.randomUUID(), name: chosen.name, size: chosen.size, subjectId,
        status: "Uploading", demoUploadStarted: Date.now(),
      };
      workspace.update((state) => ({ ...state, materials: [record, ...state.materials.filter((item) => item.id !== replacementId)] }));
      setFilter(subjectId);
      setStatus("");
      setQuery("");
      setUploading(false);
      setProvidedFile(null);
      setFeedback(`${chosen.name} added to the demo library. Processing is simulated.`);
    } catch {
      setError("This file could not be read. Try selecting it again.");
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
        <Upload /><h2>Drop a text-based PDF here</h2><p>Up to 5 MB. The demo saves file metadata and simulates processing.</p>
        <Button onClick={() => openUpload()}>Browse files</Button>
      </div>
      {feedback && <p className={css.feedback} role="status">{feedback}</p>}
      <div className={css.toolbar}>
        <SearchField label="Search documents" value={query} onChange={setQuery} />
        <select className={ui.control} aria-label="Filter by subject" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">All subjects</option>{subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={ui.control} aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
        </select>
      </div>
      {shown.length ? <div className={css.tableWrap}>
        <table className={css.table} aria-label="Documents">
          <thead><tr>{["Document", "Subject", "Size", "Pages", "Status", "Actions"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{shown.map((file) => <tr key={file.id}>
            <td className={css.fileName}><strong>{file.name}</strong><small>PDF</small></td>
            <td data-label="Subject">{subjects.find((item) => item.id === file.subjectId)?.name ?? "Unavailable"}</td>
            <td data-label="Size">{formatSize(file.size)}</td><td data-label="Pages">{file.pages ?? "—"}</td>
            <td data-label="Status"><Badge tone={file.status === "Ready" ? "success" : file.status === "Failed" ? "failure" : "warning"}>{file.status}</Badge></td>
            <td><button className={ui.textButton} type="button" aria-label={`View ${file.name}`} onClick={() => setDetail(file.id)}>{file.status === "Ready" ? "Open" : "Details"}</button></td>
          </tr>)}</tbody>
        </table></div>
        : <Empty title="No documents found" detail="Try a different search or clear your filters." />}
      {inspected && <DocumentDetail key={inspected.id} file={inspected} close={() => setDetail("")} replace={() => { setDetail(""); openUpload(null, inspected); }} />}
      {uploading && <Dialog title={replacing ? "Replace PDF" : "Add a PDF"} onClose={() => { if (!reading) setUploading(false); }}>
        {subjects.length ? <form className={ui.form} onSubmit={submit}>
          <label className={ui.field}>Subject
            <select className={ui.control} name="subject" defaultValue={replacing?.subjectId || filter || subjects[0].id}>
              {subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className={ui.field}>Choose a PDF<input className={ui.control} type="file" ref={fileInput} accept=".pdf,application/pdf" /></label>
          {providedFile && <p><FileText /> {providedFile.name}</p>}
          {replacing && <p>Replacing <strong>{replacing.name}</strong> makes citations to the old PDF unavailable.</p>}
          <p className={css.formHelp}>Only metadata is saved in this browser. Use a sample PDF.</p>
          {error && <p role="alert" className={ui.error}>{error}</p>}
          <div className={ui.formActions}><Button onClick={() => setUploading(false)} disabled={reading}>Cancel</Button><Button variant="primary" type="submit" disabled={reading}>{reading ? "Reading PDF…" : replacing ? "Replace PDF" : "Add PDF"}</Button></div>
        </form> : <Empty title="Create a subject first" detail="A PDF needs a subject to appear in the library."><Link href="/subjects" className={ui.textButton}>Go to subjects</Link></Empty>}
      </Dialog>}
    </div>
  );
}
