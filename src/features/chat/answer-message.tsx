"use client";

import { ArrowUpRight, Check, TriangleAlert } from "lucide-react";
import { Mark } from "@/components/brand";
import { Badge, Notice } from "@/components/ui";
import type { Answer, Passage, Turn } from "@/services/workspace-types";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/chat.module.css";

const assessments = {
  supported: { label: "Supported by sources", tone: "success" },
  partial: { label: "Partially supported", tone: "warning" },
  conflict: { label: "Conflicting sources", tone: "warning" },
  insufficient: { label: "Insufficient evidence", tone: "warning" },
} as const;

function PassageText({ passage, answer, active, pick }: { passage: Passage; answer: Answer; active?: string; pick: (id: string) => void }) {
  const separator = passage.text.indexOf(": ");
  const prefix = separator > 0 && separator < 22 ? passage.text.slice(0, separator + 1) : "";
  return <>{prefix ? <><strong>{prefix}</strong>{passage.text.slice(prefix.length)}</> : passage.text}
    {passage.citations?.map((id) => {
      const index = answer.sources.findIndex((source) => source.id === id);
      if (index < 0) return null;
      const source = answer.sources[index];
      return <button type="button" key={id} className={css.citation} aria-label={`Citation ${index + 1}: ${source.fileName}, page ${source.page}`}
        aria-pressed={id === active} onClick={() => pick(id)}><span>{index + 1}</span></button>;
    })}
  </>;
}

export function AnswerMessage({ turn, active, saved, showSources, toggleSave, toggleFlag, copy }: {
  turn: Turn;
  active?: string;
  saved?: boolean;
  showSources: (id?: string, conflicts?: boolean) => void;
  toggleSave: () => void;
  toggleFlag: () => void;
  copy: (text: string) => void;
}) {
  const { answer } = turn;
  const { label, tone } = assessments[answer.status];
  const pick = (id: string) => showSources(id);
  const text = (item: Passage) => <PassageText passage={item} answer={answer} active={active} pick={pick} />;
  const snippets = [answer.intro.text, answer.heading, ...(answer.points?.map((item) => item.text) ?? []), answer.conclusion].filter(Boolean);
  return (
    <article className={css.turn}>
      <p className={css.question}>{turn.question}</p>
      <div className={css.answer}>
        <header className={css.answerHeader}><Mark /><strong>WADE</strong><Badge tone={tone}>{tone === "success" ? <Check /> : <TriangleAlert />}{label}</Badge></header>
        <div className={css.prose}>
          <p>{text(answer.intro)}</p>
          {answer.heading && <h2>{answer.heading}</h2>}
          {answer.points && <ol>{answer.points.map((item) => <li key={item.text}>{text(item)}</li>)}</ol>}
          {answer.conclusion && <p>{answer.conclusion}</p>}
        </div>
        {answer.notice && <div className={css.notice}><Notice title={answer.notice.title}>{answer.notice.detail}</Notice></div>}
        <div className={css.tools}>
          <button type="button" className={ui.textButton} onClick={() => copy(snippets.join("\n\n"))}>Copy</button>
          <button type="button" className={ui.textButton} aria-pressed={saved ?? false} onClick={toggleSave}>{saved ? "Saved" : "Save"}</button>
          <button type="button" className={ui.textButton} aria-pressed={turn.flagged ?? false} onClick={toggleFlag}>{turn.flagged ? "Flagged" : "Flag"}</button>
          {answer.status === "conflict" && <button type="button" className={ui.textButton} onClick={() => showSources(undefined, true)}>View conflict</button>}
          {answer.sources.length > 0 && <button className={`${ui.textButton} ${css.sourcesLink}`} type="button" onClick={() => showSources()}>{answer.sources.length} cited source{answer.sources.length === 1 ? "" : "s"} <ArrowUpRight /></button>}
        </div>
      </div>
    </article>
  );
}
