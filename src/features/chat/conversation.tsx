"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button, ButtonLink, Dialog, Empty } from "@/components/ui";
import { providers, suggestedQuestions } from "@/mocks/fixtures";
import { conversationHref } from "@/services/demo-routes";
import { limits, useWorkspace, workspace } from "@/services/workspace";
import type { Conversation as ConversationData, Turn } from "@/services/workspace-types";
import { AnswerMessage } from "./answer-message";
import { SourceInspector } from "./source-inspector";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/chat.module.css";

const desktopQuery = "(min-width: 1200px)";
function subscribeDesktop(listener: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const isDesktop = () => window.matchMedia(desktopQuery).matches;
const desktopOnServer = () => true;

export function ConversationRoute({ conversationId }: { conversationId?: string }) {
  const search = useSearchParams();
  const id = conversationId ?? search.get("conversation") ?? undefined;
  const subject = search.get("subject") ?? undefined;
  const source = search.get("source") ?? undefined;
  return <Conversation key={JSON.stringify([id, subject, source])} id={id} initialSubject={subject} initialSource={source} />;
}

export function Conversation({ id, initialSubject, initialSource }: { id?: string; initialSubject?: string; initialSource?: string }) {
  const state = useWorkspace();
  const router = useRouter();
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, desktopOnServer);
  const record = state.conversations.find((item) => item.id === id);
  const [selectedSubject, setSelectedSubject] = useState(initialSubject ?? "");
  const activeSubjectId = record?.subjectId || selectedSubject || state.subjects[0]?.id || "";
  const subject = state.subjects.find((item) => item.id === activeSubjectId);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [sourcePick, setSourcePick] = useState<{ turnId?: string; id?: string }>({ id: initialSource });
  const [sheet, setSheet] = useState(Boolean(initialSource));
  const [conflicts, setConflicts] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const turns = record?.turns ?? [];
  const turnCount = turns.length;
  const following = useRef(turnCount);
  const activeTurn = turns.find((turn) => turn.id === sourcePick.turnId) ?? turns.at(-1);
  const answer = activeTurn?.answer;
  const activeSource = answer?.sources.find((source) => source.id === sourcePick.id) ?? answer?.sources[0];
  const provider = providers.find((item) => item.modelId === state.modelId);
  const connection = state.connections.find((item) => item.providerId === provider?.id);
  const readyFiles = state.materials.filter((file) => file.subjectId === activeSubjectId && file.status === "Ready").length;

  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    const panel = thread.current;
    if (panel && turnCount > following.current) panel.scrollTop = panel.scrollHeight;
    following.current = turnCount;
  }, [turnCount]);

  function showSources(turn: Turn, citation?: string, showConflict = false) {
    setSourcePick({ id: citation, turnId: turn.id });
    setConflicts(showConflict);
    setSheet(!desktop);
  }

  function stop() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setBusy(false);
    setStatus("Stopped. Your question is still in the composer.");
    textarea.current?.focus();
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (timer.current !== null) return;
    const message = question.trim();
    setError("");
    setStatus("");
    if (!message) return setError("Enter a question first.");
    if (!subject) return setError("Choose a subject with study materials.");
    if (!provider || !connection) return setError("Select a connected sample model in AI settings.");
    if (!connection.valid) return setError("The sample connection was rejected. Replace it in AI settings.");
    if (!navigator.onLine) return setError("You’re offline. Reconnect and send the question again.");
    if (!record && state.conversations.length >= limits.chats) return setError("The demo history is full. Delete a conversation before starting another.");
    setBusy(true);
    setStatus("Checking sample passages…");
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setBusy(false);
      setStatus("");
      const current = workspace.getSnapshot();
      const existing = current.conversations.find((item) => item.id === id);
      if (!current.subjects.some((item) => item.id === subject.id) || (id && !existing)) {
        return setError("The subject or conversation is no longer available.");
      }
      if (!current.connections.some((item) => item.providerId === provider.id && item.valid)) {
        return setError("The selected sample connection is no longer available. Review AI settings.");
      }
      if (!existing && current.conversations.length >= limits.chats) {
        return setError("The demo history is full. Delete a conversation before starting another.");
      }
      const turn: Turn = {
        id: crypto.randomUUID(), question: message, modelId: provider.modelId, funding: "personal",
        answer: workspace.answer(message, subject.id, current.materials),
      };
      const chat: ConversationData = existing ? { ...existing, turns: [...existing.turns, turn], date: "Today" }
        : { id: crypto.randomUUID(), title: message.length > 70 ? message.slice(0, 67) + "…" : message,
          subjectId: subject.id, date: "Today", turns: [turn] };
      workspace.update((latest) => ({
        ...latest, conversations: [chat, ...latest.conversations.filter((item) => item.id !== chat.id)],
      }));
      setQuestion("");
      setConflicts(false);
      setSourcePick({ turnId: turn.id });
      if (!existing) router.replace(conversationHref(chat.id));
      else textarea.current?.focus({ preventScroll: true });
    }, 560);
  }

  function updateConversation(change: (conversation: ConversationData) => ConversationData) {
    workspace.update((current) => ({
      ...current, conversations: current.conversations.map((item) => item.id === record?.id ? change(item) : item),
    }));
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Answer copied.");
    } catch {
      setStatus("Clipboard unavailable. Select the answer text to copy it.");
    }
  }

  if (id && !record) return <div className={css.thread}><Empty title="Conversation unavailable" detail="This conversation does not exist in the current demo."><ButtonLink href="/chats">Back to chats</ButtonLink></Empty></div>;

  const inspector = <SourceInspector answer={answer} source={activeSource} materials={state.materials} showConflict={conflicts}
    setShowConflict={setConflicts} select={(sourceId) => setSourcePick({ turnId: activeTurn?.id, id: sourceId })} />;

  return (
    <div className={css.layout}>
      <div className={css.center}>
        <div className={css.thread} ref={thread} tabIndex={0} role="region" aria-label="Study conversation">
          <div className={css.measure}>
            <header className={css.hero}>
              <div>
                <p className={ui.eyebrow}>{subject?.id === "dbms" ? "DBMS" : subject?.name ?? "Study workspace"} / Demo study session</p>
                {turns.length > 1 ? <h1 className={css.compact}>{record?.title}</h1>
                  : <h1>Understand,<br /><em>not just remember<span>.</span></em></h1>}
              </div>
              {desktop && <span className={css.pipeline}>Material&nbsp; → &nbsp;<b>Evidence</b>&nbsp; → &nbsp;Answer</span>}
            </header>
            {!turns.length && <section className={css.newPanel} aria-label="Start a conversation">
              {state.subjects.length ? <>
                <label className={ui.field}>Subject<select className={ui.control} value={activeSubjectId} onChange={(event) => setSelectedSubject(event.target.value)} disabled={busy}>
                  {state.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <p>{readyFiles} ready PDF{readyFiles === 1 ? "" : "s"} · <Link className={ui.textButton} href={`/documents?subject=${activeSubjectId}&upload=1`}>Add study material</Link></p>
                {Boolean(suggestedQuestions[activeSubjectId]?.length) && <>
                  <h2 className={ui.eyebrow}>Try a sample question</h2>
                  <div className={css.suggestions}>{suggestedQuestions[activeSubjectId].map((item) => <Button key={item} disabled={busy} onClick={() => { setQuestion(item); textarea.current?.focus(); }}>{item}</Button>)}</div>
                </>}
              </> : <Empty title="Start with a subject" detail="Create a subject before opening a conversation."><ButtonLink href="/subjects">Go to subjects</ButtonLink></Empty>}
            </section>}
            {turns.map((turn) => <AnswerMessage key={turn.id} turn={turn}
              active={turn.id === activeTurn?.id ? activeSource?.id : undefined} saved={record?.saved}
              showSources={(source, showConflict) => showSources(turn, source, showConflict)}
              copy={copy}
              toggleSave={() => updateConversation((item) => ({ ...item, saved: !item.saved }))}
              toggleFlag={() => updateConversation((item) => ({ ...item, turns: item.turns.map((entry) => entry.id === turn.id ? { ...entry, flagged: !entry.flagged } : entry) }))} />)}
          </div>
        </div>
        <div className={css.composerWrap}>
          <form className={css.measure} onSubmit={send}>
            {error && <p className={css.error} role="alert">{error}</p>}
            {status && <p className={css.statusLine} role="status">{status}</p>}
            <div className={css.composer}>
              <Link href={activeSubjectId ? `/documents?subject=${activeSubjectId}&upload=1` : "/subjects"} className={css.attach} aria-label="Add study material" title="Add study material"><Paperclip /></Link>
              <textarea ref={textarea} rows={1} aria-label="Study question" placeholder="Ask anything from your materials…" value={question} maxLength={2000}
                onChange={(event) => setQuestion(event.target.value)} readOnly={busy}
                onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !busy) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
              {busy ? <Button key="stop" className={css.send} onClick={(event) => { event.preventDefault(); stop(); }} aria-label="Stop response"><Square /></Button>
                : <Button key="send" className={css.send} type="submit" variant="primary" aria-label="Send question" disabled={!question.trim() || !subject}><ArrowUp /></Button>}
            </div>
            <div className={css.composerMeta}>
              <Link href="/settings/models">{provider ? provider.model : "Choose a model"} · Funding: {connection?.valid ? "My key (demo)" : "Unavailable"}</Link>
              <span>Sample answers · Check cited material</span>
            </div>
          </form>
        </div>
      </div>
      <aside className={css.inspector} aria-label="Evidence inspector">{inspector}</aside>
      {!desktop && sheet && <Dialog title="Evidence inspector" sheet onClose={() => setSheet(false)}>{inspector}</Dialog>}
    </div>
  );
}
