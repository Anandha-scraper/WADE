"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button, ButtonLink, Dialog, Empty } from "@/components/ui";
import { conversationHref } from "@/services/routes";
import { modelName, useWorkspace, workspace, type Funding } from "@/services/workspace";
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
  const [record, setRecord] = useState<ConversationData | null>(null);
  const [fetchError, setFetchError] = useState("");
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
  const pending = useRef<AbortController | null>(null);
  const [funding, setFunding] = useState<Funding>("personal");
  const turns = record?.turns ?? [];
  const turnCount = turns.length;
  const following = useRef(turnCount);
  const activeTurn = turns.find((turn) => turn.id === sourcePick.turnId) ?? turns.at(-1);
  const answer = activeTurn?.answer;
  const activeSource = answer?.sources.find((source) => source.id === sourcePick.id) ?? answer?.sources[0];
  const model = funding === "personal" ? state.personal?.model : state.policy.open ? state.policy.model : undefined;
  const readyFiles = state.materials.filter((file) => file.subjectId === activeSubjectId && file.status === "Ready").length;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    workspace.getChat(id, controller.signal).then(setRecord, (failure: Error) => {
      if (!controller.signal.aborted) setFetchError(failure.message);
    });
    return () => controller.abort();
  }, [id]);
  useEffect(() => () => pending.current?.abort(), []);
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
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setStatus("Stopped waiting. A request already sent to OpenAI may still finish.");
    textarea.current?.focus();
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const message = question.trim();
    setError("");
    setStatus("");
    if (!message) return setError("Enter a question first.");
    if (!subject) return setError("Choose a subject with study materials.");
    if (!model) return setError("Choose an available model funding source.");
    if (!navigator.onLine) return setError("You’re offline. Reconnect and send the question again.");
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setStatus("Searching your PDFs…");
    try {
      const result = await workspace.ask({ subjectId: subject.id, chatId: id, question: message, model, funding }, controller.signal);
      if (controller.signal.aborted) return;
      setRecord(result.conversation);
      setQuestion("");
      setConflicts(false);
      setSourcePick({ turnId: result.turnId });
      void workspace.refresh();
      if (!id) router.replace(conversationHref(result.chatId));
      else textarea.current?.focus({ preventScroll: true });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not complete the request.");
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); setStatus(""); }
    }
  }

  async function updateConversation(action: "chat_save" | "flag", input: Record<string, unknown>) {
    if (!record) return;
    try {
      await workspace.mutate(action, input);
      setRecord(await workspace.getChat(record.id));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save your change."); }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Answer copied.");
    } catch {
      setStatus("Clipboard unavailable. Select the answer text to copy it.");
    }
  }

  if (id && !record) return <div className={css.thread}>{fetchError ? <Empty title="Conversation unavailable" detail={fetchError}><ButtonLink href="/chats">Back to chats</ButtonLink></Empty> : <p role="status">Loading conversation…</p>}</div>;

  const inspector = <SourceInspector answer={answer} source={activeSource} materials={state.materials} showConflict={conflicts}
    setShowConflict={setConflicts} select={(sourceId) => setSourcePick({ turnId: activeTurn?.id, id: sourceId })} />;

  return (
    <div className={css.layout}>
      <div className={css.center}>
        <div className={css.thread} ref={thread} tabIndex={0} role="region" aria-label="Study conversation">
          <div className={css.measure}>
            <header className={css.hero}>
              <div>
                <p className={ui.eyebrow}>{subject?.name ?? "Study workspace"} / Study session</p>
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
              </> : <Empty title="Start with a subject" detail="Create a subject before opening a conversation."><ButtonLink href="/subjects">Go to subjects</ButtonLink></Empty>}
            </section>}
            {turns.map((turn) => <AnswerMessage key={turn.id} turn={turn}
              active={turn.id === activeTurn?.id ? activeSource?.id : undefined} saved={record?.saved}
              showSources={(source, showConflict) => showSources(turn, source, showConflict)}
              copy={copy}
              toggleSave={() => void updateConversation("chat_save", { id: record?.id, saved: !record?.saved })}
              toggleFlag={() => void updateConversation("flag", { chatId: record?.id, id: turn.id, flagged: !turn.flagged })} />)}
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
              {busy ? <Button key="stop" className={css.send} onClick={(event) => { event.preventDefault(); stop(); }} aria-label="Stop waiting"><Square /></Button>
                : <Button key="send" className={css.send} type="submit" variant="primary" aria-label="Send question" disabled={!question.trim() || !subject}><ArrowUp /></Button>}
            </div>
            <div className={css.composerMeta}>
              <label>Funding{" "}
                <select aria-label="Model funding" value={funding} disabled={busy} onChange={(event) => setFunding(event.target.value === "shared" ? "shared" : "personal")}>
                  <option value="personal">My key{state.personal ? "" : " · unavailable"}</option>
                  <option value="shared" disabled={!state.policy.open || !state.policy.model}>Admin-provided</option>
                </select>
              </label>
              <Link href="/settings/models">{model ? modelName(model) : "Set up model access"}</Link>
            </div>
          </form>
        </div>
      </div>
      <aside className={css.inspector} aria-label="Evidence inspector">{inspector}</aside>
      {!desktop && sheet && <Dialog title="Evidence inspector" sheet onClose={() => setSheet(false)}>{inspector}</Dialog>}
    </div>
  );
}
