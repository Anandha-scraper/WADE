"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, FileText, Folder, MessageSquare, Plus, Trash2, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, ButtonLink, Dialog, Empty } from "@/components/ui";
import { conversationHref, subjectHref } from "@/services/routes";
import { formatDate, modelName, useWorkspace, workspace } from "@/services/workspace";
import type { Conversation, Subject } from "@/services/workspace-types";
import { PageHeading, Section, Stat } from "./structure";
import css from "@/styles/features/library.module.css";
import ui from "@/styles/ui/primitives.module.css";

function SubjectCard({ subject }: { subject: Subject }) {
  const { materials } = useWorkspace();
  const files = materials.filter((file) => file.subjectId === subject.id);
  const ready = files.filter((file) => file.status === "Ready").length;
  const working = files.filter((file) => ["Uploading", "Queued", "Processing"].includes(file.status)).length;
  return <article className={css.card}>
    <div className={css.cardTop}><span className={ui.square}><Folder /></span><Badge>{files.length} PDF{files.length === 1 ? "" : "s"}</Badge></div>
    <h3>{subject.name}</h3>{subject.description && <p>{subject.description}</p>}
    <div className={css.cardFoot}><Link className={ui.textButton} href={subjectHref(subject.id)}>Open subject <ArrowRight /></Link><small>{working ? `${working} processing` : `${ready} ready`}</small></div>
  </article>;
}

function RecentList({ conversations }: { conversations: Conversation[] }) {
  const { subjects } = useWorkspace();
  return <div className={css.list}>{conversations.map((conversation) => {
    const subject = subjects.find((item) => item.id === conversation.subjectId);
    return (
      <Link href={conversationHref(conversation.id)} key={conversation.id} className={`${css.row} ${css.rowAction}`}>
        <span className={ui.square}><MessageSquare /></span>
        <span className={css.rowContent}><strong>{conversation.title}</strong><small>{subject?.name ?? "Subject"} · {formatDate(conversation.date)}</small></span>
      </Link>
    );
  })}</div>;
}

export function StudyHome() {
  const state = useWorkspace();
  const { subjects, conversations, materials, limits, personal, policy } = state;
  const count = materials.length;
  const model = personal?.model ?? (policy.open ? policy.model : null);
  return (
    <div className={css.page}>
      <PageHeading label="Your study space" title={<>What are you <em>learning?</em></>} description="Pick up where you left off, or start from a new source."
        action={<ButtonLink href="/chat" variant="primary"><Plus /> New conversation</ButtonLink>} />
      {subjects.length ? <div className={`${css.grid} ${css.subjectList}`}>{subjects.map((subject) => <SubjectCard subject={subject} key={subject.id} />)}</div>
        : <Empty title="Create your first subject" detail="Group course materials so you can study them together."><ButtonLink href="/subjects">Go to subjects</ButtonLink></Empty>}
      <Section title="Recent conversations" action={<Link href="/chats" className={ui.textButton}>View all <ArrowRight /></Link>}>
        {conversations.length ? <RecentList conversations={conversations.slice(0, 3)} /> : <Empty title="Your history is empty" detail="Start a conversation and it will appear here." />}
      </Section>
      <Section title="Your workspace limits" action={<Link href="/usage" className={ui.textButton}>View usage <ArrowRight /></Link>}>
        <div className={`${css.grid} ${css.quotas}`}>
          <Stat label="Subjects" value={`${subjects.length} / ${limits.subjects}`} detail="Subject folders" progress={{ value: subjects.length, max: limits.subjects }} />
          <Stat label="Documents" value={`${count} / ${limits.files}`} detail="Active PDFs" progress={{ value: count, max: limits.files }} />
          <Stat label="Model funding" value={personal ? "My key" : model ? "Shared" : "Unavailable"} detail={model ? modelName(model) : "Set up a personal key in AI settings"} />
        </div>
      </Section>
    </div>
  );
}

function CreateSubject({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { id } = await workspace.mutate<{ id: string }>("subject_create", { name: data.get("name"), description: data.get("description") });
      onClose();
      router.push(subjectHref(id));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not create the subject."); }
    finally { setBusy(false); }
  }

  return <Dialog title="Create subject" onClose={onClose}>
    <form className={ui.form} onSubmit={submit}>
      <label className={ui.field}>Subject name<input className={ui.control} name="name" required maxLength={80} /></label>
      <label className={ui.field}>Description <textarea className={ui.control} name="description" rows={3} maxLength={180} /></label>
      {error && <p className={ui.error} role="alert">{error}</p>}
      <div className={ui.formActions}><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>Create subject</Button></div>
    </form>
  </Dialog>;
}

export function SubjectsRoute() {
  const id = useSearchParams().get("subject");
  return id ? <SubjectDetail key={id} id={id} /> : <Subjects />;
}

export function Subjects() {
  const { subjects, materials } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const first = subjects[0];
  const recent = first && materials.filter((file) => file.subjectId === first.id).slice(0, 3);
  return (
    <div className={css.page}>
      <PageHeading label="Subjects / Your library" title={<>A place for <em>every subject.</em></>} description="Keep PDFs and conversations organized in one place."
        action={<Button onClick={() => setCreating(true)}><Plus /> Create subject</Button>} />
      {subjects.length > 0 ? <div className={css.grid}>{subjects.map((subject) => <SubjectCard subject={subject} key={subject.id} />)}</div>
        : <Empty title="No subjects yet" detail="Create a subject to organize the documents you want to study." />}
      {recent && recent.length > 0 && <Section title={first.name + " · Recent documents"} action={<Link href={subjectHref(first.id)} className={ui.textButton}>View subject <ArrowRight /></Link>}>
        <div className={css.list}>{recent.map((file) => (
          <Link key={file.id} href={"/documents?subject=" + first.id + "&file=" + file.id} className={`${css.row} ${css.rowAction}`}>
            <span className={ui.square}><FileText /></span><span className={css.rowContent}><strong>{file.name}</strong><small>{file.pages ? file.pages + " pages" : "Text-based PDF"}</small></span><Badge tone={file.status === "Ready" ? "success" : undefined}>{file.status}</Badge>
          </Link>
        ))}</div>
      </Section>}
      {creating && <CreateSubject onClose={() => setCreating(false)} />}
    </div>
  );
}

export function SubjectDetail({ id }: { id: string }) {
  const router = useRouter();
  const { subjects, materials, conversations } = useWorkspace();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const subject = subjects.find((item) => item.id === id);
  if (!subject) return <div className={css.page}><Empty title="Subject unavailable" detail="This subject is unavailable in your workspace."><ButtonLink href="/subjects">Back to subjects</ButtonLink></Empty></div>;
  const files = materials.filter((file) => file.subjectId === id);
  const chats = conversations.filter((conversation) => conversation.subjectId === id);

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await workspace.mutate("subject_delete", { id });
      setConfirm(false);
      router.replace("/subjects");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not delete the subject."); }
    finally { setDeleting(false); }
  }

  return (
    <div className={css.page}>
      <PageHeading label="Subjects / Overview" title={subject.name} description={subject.description || `${files.length} PDFs · ${chats.length} conversations`}
        action={<ButtonLink href={"/chat?subject=" + id} variant="primary"><Plus /> New conversation</ButtonLink>} />
      <Section title="Documents" action={<ButtonLink href={"/documents?subject=" + id + "&upload=1"}><Upload /> Upload PDF</ButtonLink>}>
        {files.length ? <div className={css.list}>{files.map((file) => (
          <Link key={file.id} href={"/documents?subject=" + id + "&file=" + file.id} className={`${css.row} ${css.rowAction}`}>
            <span className={ui.square}><FileText /></span><span className={css.rowContent}><strong>{file.name}</strong></span><Badge tone={file.status === "Ready" ? "success" : file.status === "Failed" ? "failure" : "warning"}>{file.status}</Badge>
          </Link>
        ))}</div> : <Empty title="No PDFs yet" detail="Add a text-based PDF to this subject." />}
      </Section>
      <Section title="Conversations">{chats.length ? <RecentList conversations={chats} /> : <Empty title="No study conversations" detail="Start with a question about this subject." />}</Section>
      <Section title="Manage subject"><Button variant="danger" onClick={() => setConfirm(true)}><Trash2 /> Delete subject</Button></Section>
      {confirm && <Dialog title="Delete subject?" onClose={() => setConfirm(false)}>
        <div className={ui.form}><p>Delete <strong>{subject.name}</strong>, {files.length} document records, and {chats.length} conversations from your workspace?</p>
          {error && <p role="alert">{error}</p>}
          <div className={ui.formActions}><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" onClick={remove} disabled={deleting}>Delete subject</Button></div>
        </div>
      </Dialog>}
    </div>
  );
}
