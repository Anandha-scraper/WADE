"use client";

import Link from "next/link";
import { Bookmark, MessageSquare, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, ButtonLink, Dialog, Empty, SearchField } from "@/components/ui";
import { conversationHref } from "@/services/routes";
import { formatDate, useWorkspace, workspace } from "@/services/workspace";
import { PageHeading } from "./structure";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/library.module.css";

export function History() {
  const { conversations, subjects } = useWorkspace();
  const [query, setQuery] = useState("");
  const [onlySaved, setOnlySaved] = useState(false);
  const [action, setAction] = useState<{ id: string; type: "rename" | "delete" } | null>(null);
  const [error, setError] = useState("");
  const current = conversations.find((item) => item.id === action?.id);
  const shown = conversations.filter((item) =>
    (!onlySaved || item.saved) && (item.title + " " + subjects.find((subject) => subject.id === item.subjectId)?.name)
      .toLowerCase().includes(query.trim().toLowerCase()),
  );

  const [busy, setBusy] = useState(false);
  async function save(change: "chat_rename" | "chat_delete", title?: string) {
    if (busy || !current) return;
    setBusy(true);
    setError("");
    try { await workspace.mutate(change, { id: current.id, title }); setAction(null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save your change."); }
    finally { setBusy(false); }
  }

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title")).trim();
    if (!title) return setError("Enter a conversation title.");
    void save("chat_rename", title);
  }

  function openAction(id: string, type: "rename" | "delete") {
    setError("");
    setAction({ id, type });
  }

  return (
    <div className={css.page}>
      <PageHeading label="Your study history" title={<>Past <em>conversations.</em></>} description="Return to a question, revisit its evidence, or tidy up your history."
        action={<ButtonLink href="/chat" variant="primary"><Plus /> New conversation</ButtonLink>} />
      <div className={css.toolbar}>
        <SearchField label="Search conversations" value={query} onChange={setQuery} />
        <Button aria-pressed={onlySaved} variant={onlySaved ? "primary" : undefined} onClick={() => setOnlySaved(!onlySaved)}><Bookmark /> Bookmarked</Button>
      </div>
      {shown.length ? <div className={css.list}>{shown.map((item) =>
        <div className={css.row} key={item.id}>
          <span className={ui.square}><MessageSquare /></span>
          <div className={css.rowContent}><Link href={conversationHref(item.id)}><strong>{item.title}</strong></Link><small>{subjects.find((subject) => subject.id === item.subjectId)?.name ?? "Subject unavailable"} · {formatDate(item.date)}</small></div>
          {item.saved && <Badge tone="blue">Bookmarked</Badge>}
          <div className={css.rowActions}>
            <button className={ui.textButton} type="button" onClick={() => openAction(item.id, "rename")} aria-label={`Rename ${item.title}`}>Rename</button>
            <button className={ui.textButton} type="button" onClick={() => openAction(item.id, "delete")} aria-label={`Delete ${item.title}`}>Delete</button>
          </div>
        </div>)}</div> : <Empty title={onlySaved ? "No bookmarks found" : "No conversations found"} detail="Adjust the filters or start a new study session." />}
      {current && action?.type === "rename" && <Dialog title="Rename conversation" onClose={() => setAction(null)}>
        <form className={ui.form} onSubmit={rename}>
          <label className={ui.field}>Title<input className={ui.control} name="title" defaultValue={current.title} required maxLength={100} /></label>
          {error && <p className={ui.error} role="alert">{error}</p>}
          <div className={ui.formActions}><Button onClick={() => setAction(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>Save title</Button></div>
        </form>
      </Dialog>}
      {current && action?.type === "delete" && <Dialog title="Delete conversation?" onClose={() => setAction(null)}>
        <div className={ui.form}><p>Remove <strong>{current.title}</strong> and its answer history from your workspace?</p>
          {error && <p role="alert">{error}</p>}
          <div className={ui.formActions}><Button onClick={() => setAction(null)}>Cancel</Button><Button variant="danger" disabled={busy} onClick={() => void save("chat_delete")}>Delete conversation</Button></div>
        </div>
      </Dialog>}
    </div>
  );
}
