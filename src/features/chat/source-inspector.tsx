"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, ArrowUpRight, FileText } from "lucide-react";
import { Badge, Button, Empty, Notice } from "@/components/ui";
import type { Answer, Citation, Material } from "@/services/workspace-types";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/chat.module.css";

export function SourceInspector({ answer, source, select, materials, showConflict, setShowConflict }: {
  answer?: Answer;
  source?: Citation;
  select: (id: string) => void;
  materials: Material[];
  showConflict: boolean;
  setShowConflict: (value: boolean) => void;
}) {
  const sources = answer?.sources ?? [];
  const index = sources.findIndex((item) => item.id === source?.id);
  const material = materials.find((item) => item.id === source?.materialId && item.status === "Ready");
  const conflict = answer?.status === "conflict";

  return (
    <div className={css.inspectorBody}>
      <div className={css.tabs} aria-label="Evidence view">
        <button type="button" aria-pressed={!showConflict} onClick={() => setShowConflict(false)}>Sources <Badge tone="blue">{sources.length}</Badge></button>
        <button type="button" aria-pressed={showConflict} onClick={() => setShowConflict(true)}>Conflicts <Badge tone={conflict ? "warning" : undefined}>{conflict ? 1 : 0}</Badge></button>
      </div>
      {showConflict && (conflict ? <Notice title="Conflicting evidence">{answer.notice?.detail}</Notice> : <p className={css.sourceHint}>No conflicting claims are recorded for this answer.</p>)}
      {showConflict && conflict && answer.points?.map((claim) =>
        <button className={ui.textButton} type="button" key={claim.text} onClick={() => { if (claim.citations?.[0]) select(claim.citations[0]); setShowConflict(false); }}>{claim.text} <ArrowUpRight /></button>,
      )}
      {!showConflict && (source ? <>
        <p className={ui.eyebrow} aria-live="polite">Selected citation {String(index + 1).padStart(2, "0")} of {String(sources.length).padStart(2, "0")}</p>
        <div className={css.sourceCard}>
          <span className={ui.square}><FileText /></span>
          <div><strong>{source.fileName}</strong><small>Page {source.page} · {material ? "Your material" : "Unavailable"}</small></div>
          {material && <Link href={`/documents?subject=${material.subjectId}&file=${material.id}&page=${source.page}`} aria-label={`Open ${source.fileName} in documents`}><ArrowUpRight /></Link>}
        </div>
        {material ? <>
          <article className={css.document} aria-label={`PDF excerpt from page ${source.page}`}>
            <div className={`${ui.eyebrow} ${css.documentTitle}`}>Document excerpt</div>
            <h3>{source.heading}</h3><p><mark>{source.excerpt}</mark></p><p>{source.context}</p>
            <span className={css.pageNumber}>{source.page}{material.pages ? " / " + material.pages : ""}</span>
          </article>
          <h3 className={css.excerptTitle}>Evidence excerpt</h3>
          <blockquote className={css.excerpt}>“{source.excerpt}”</blockquote>
        </> : <Notice title="Source unavailable">This document was removed or is unavailable. The saved citation retains its file name and page.</Notice>}
        {sources.length > 1 && <>
          <p className={ui.eyebrow}>Cited material</p>
          <div className={css.sourceList}>{sources.map((item, sourceIndex) =>
            <Button key={item.id} aria-pressed={item.id === source.id} onClick={() => select(item.id)}>
              <FileText /><span>{sourceIndex + 1}. {item.fileName}<small>Page {item.page}</small></span>
            </Button>)}</div>
          <div className={css.sourceNav}>
            <Button disabled={index <= 0} onClick={() => select(sources[index - 1].id)}><ArrowLeft /> Previous</Button>
            <Button disabled={index < 0 || index >= sources.length - 1} onClick={() => select(sources[index + 1].id)}>Next citation <ArrowRight /></Button>
          </div>
        </>}
      </> : <Empty title="No cited sources" detail="When an answer includes citations, the selected passage will appear here." />)}
    </div>
  );
}
