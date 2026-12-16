"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, KeyRound, LogOut, Shield } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ButtonLink, Dialog } from "@/components/ui";
import { PageHeading, Section, Stat } from "@/features/library/structure";
import { providers } from "@/mocks/fixtures";
import { formatSize, limits, useWorkspace, workspace } from "@/services/workspace";
import type { Provider } from "@/services/workspace-types";
import ui from "@/styles/ui/primitives.module.css";
import layout from "@/styles/features/library.module.css";
import css from "@/styles/features/settings.module.css";

function ConnectionEditor({ provider, close }: { provider: Provider; close: () => void }) {
  const state = useWorkspace();
  const connection = state.connections.find((item) => item.providerId === provider.id);
  function replace(valid: boolean) {
    workspace.update((current) => ({
      ...current, connections: [...current.connections.filter((item) => item.providerId !== provider.id), { providerId: provider.id, valid, ending: "4821" }],
    }));
    close();
  }
  function remove() {
    workspace.update((current) => ({ ...current, connections: current.connections.filter((item) => item.providerId !== provider.id) }));
    close();
  }
  return <Dialog title={provider.name + " connection"} onClose={close}>
    <div className={ui.form}>
      <p>Use a sample connection to preview provider settings. {provider.model} is the example model for this provider.</p>
      <p className={ui.muted}>Live API-key entry and testing require a connected backend.</p>
      <div className={css.selection}>
        <Button variant="primary" onClick={() => replace(true)}>{connection ? "Replace with valid sample" : "Connect with valid sample"}</Button>
        <Button onClick={() => replace(false)}>Use rejected sample</Button>
        {connection && <Button variant="danger" onClick={remove}>Remove sample connection</Button>}
      </div>
    </div>
  </Dialog>;
}

export function ModelSettings() {
  const state = useWorkspace();
  const [edit, setEdit] = useState<Provider | null>(null);
  const [feedback, setFeedback] = useState("");
  const selected = providers.find((provider) => provider.modelId === state.modelId);
  const selectedConnection = state.connections.find((item) => item.providerId === selected?.id && item.valid);
  function select(modelId: string) {
    workspace.update((current) => ({ ...current, modelId }));
    setFeedback(modelId ? "Default sample model updated." : "Default model cleared.");
  }
  return (
    <div className={layout.page}>
      <PageHeading label="Preferences / AI settings" title={<>Choose your <em>intelligence.</em></>} description="Manage sample connections and choose the model and funding source for your requests." />
      <div className={css.panel}>
        <header className={css.panelHeading}><div><h2>Default request configuration</h2><p>The composer displays your model and funding source before each request.</p></div><Badge tone="blue">Demo</Badge></header>
        <div className={css.two} role="group" aria-label="Funding source">
          <label className={css.choice}><input type="radio" checked name="funding" readOnly /><span><strong>My key</strong><small>{selectedConnection ? selected?.model + " · Sample connection" : "Choose a connected sample model"}</small></span></label>
          <label className={css.choice}><input type="radio" disabled name="funding" /><span><strong>Admin-provided</strong><small>This demo account has no shared-model grant.</small></span></label>
        </div>
        <div className={css.sharedPanel}>
          <label className={ui.field}>Default model
            <select className={ui.control} value={selectedConnection ? state.modelId : ""} onChange={(event) => select(event.target.value)}>
              <option value="">No model selected</option>
              {providers.filter((provider) => state.connections.some((item) => item.providerId === provider.id && item.valid)).map((provider) => <option value={provider.modelId} key={provider.id}>{provider.model} · {provider.name}</option>)}
            </select>
          </label>
        </div>
      </div>
      <Section title="Personal provider connections">
        {feedback && <p className={css.providerFeedback} role="status">{feedback}</p>}
        <div className={css.two}>{providers.map((provider) => {
          const connection = state.connections.find((item) => item.providerId === provider.id);
          return <article className={css.panel} key={provider.id}>
            <header className={css.providerHeader}>
              <div className={css.providerIdentity}><span className={css.providerMark} aria-hidden="true">{provider.initial}</span><div><h3>{provider.name}</h3><p>Personal provider</p></div></div>
              <Badge tone={connection?.valid ? "success" : connection ? "failure" : undefined}>{connection?.valid ? "Connected" : connection ? "Rejected sample" : "Not connected"}</Badge>
            </header>
            <div className={css.providerMeta}>
              <div><span>Connection</span><strong>{connection ? "•••• " + connection.ending : "No key"}</strong></div>
              <div><span>Funding</span><strong>My key</strong></div>
            </div>
            <div className={css.providerButtons}>
              {connection ? <>
                <Button onClick={() => setFeedback(provider.name + (connection.valid ? " sample connection passed. This was a local check." : " sample connection failed. Replace the sample to retry."))}>Test connection</Button>
                <button className={ui.textButton} type="button" onClick={() => setEdit(provider)}>Manage <ArrowRight /></button>
              </> : <Button onClick={() => setEdit(provider)}><KeyRound /> Connect provider</Button>}
            </div>
          </article>;
        })}</div>
      </Section>
      {edit && <ConnectionEditor provider={edit} close={() => setEdit(null)} />}
    </div>
  );
}

export function Usage() {
  const { materials, subjects, conversations } = useWorkspace();
  const active = materials.filter((file) => file.status !== "Failed");
  const storage = active.reduce((sum, file) => sum + file.size, 0);
  const requests = conversations.reduce((sum, chat) => sum + chat.turns.length, 0);
  return <div className={layout.page}>
    <PageHeading label="Account / Usage" title={<>Workspace <em>usage.</em></>} description="Review your browser-local demo library and history." />
    <div className={layout.grid}>
      <Stat label="Subjects" value={`${subjects.length} / ${limits.subjects}`} detail="Subject folders" progress={{ value: subjects.length, max: limits.subjects }} />
      <Stat label="Documents" value={`${active.length} / ${limits.files}`} detail={storage ? formatSize(storage) + " in recorded file sizes" : "No active PDFs"} progress={{ value: active.length, max: limits.files }} />
      <Stat label="Conversations" value={`${conversations.length} / ${limits.chats}`} detail={`${requests} study questions visible in history`} progress={{ value: conversations.length, max: limits.chats }} />
    </div>
    <Section title="Requests and estimates"><div className={css.panel}>
      <h3>Live estimates unavailable</h3><p>Demo answers use sample passages. Provider token, latency, and cost estimates appear when a live service is connected.</p>
    </div></Section>
  </div>;
}

export function AccountSettings({ adminPreview }: { adminPreview: boolean }) {
  const { memory, theme } = useWorkspace();
  const router = useRouter();
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);
  function clear() {
    workspace.update((current) => ({ ...current, subjects: [], materials: [], conversations: [], connections: [], modelId: "", memory: false }));
    setClearing(false);
    setCleared(true);
  }
  return <div className={layout.page}>
    <PageHeading label="Account / Preferences" title={<>Make it <em>yours.</em></>} description="Manage your demo appearance, memory preference, and browser-local records."
      action={<Button onClick={() => router.push("/")}><LogOut /> Exit demo</Button>} />
    <div className={css.two}>
      <section className={css.panel}>
        <h2>Appearance</h2>
        <label className={ui.field}>Theme<select className={ui.control} value={theme} onChange={(event) => {
          const value = event.target.value === "dark" ? "dark" : "light";
          workspace.update((current) => ({ ...current, theme: value }));
        }}><option value="light">Light · Paper</option><option value="dark">Dark</option></select></label>
      </section>
      <section className={css.panel}><h2>Study memory</h2>
        <label className={css.check}><input type="checkbox" checked={memory} onChange={(event) => workspace.update((current) => ({ ...current, memory: event.target.checked }))} /> Remember study preferences</label>
        <p>This saves a local preference. Demo answers still come from fixed example passages.</p>
      </section>
    </div>
    <Section title="Data and privacy"><div className={`${css.panel} ${css.textStack}`}>
      <p>Your demo records remain in this browser. Sample PDF contents and provider credentials aren’t stored.</p>
      <div><Button variant="danger" onClick={() => setClearing(true)}>Clear demo study data</Button></div>
      {cleared && <p role="status">Demo study data cleared.</p>}
    </div></Section>
    {adminPreview && <Section title="Admin preview"><div className={`${css.panel} ${css.textStack}`}>
      <p>Review account access controls with fictional records.</p>
      <div><ButtonLink href="/admin"><Shield /> Open admin preview</ButtonLink></div>
    </div></Section>}
    <Section title="Account access"><div className={css.panel}><Link className={ui.textButton} href="/sign-in">View Google sign-in status <ArrowRight /></Link></div></Section>
    {clearing && <Dialog title="Clear demo study data?" onClose={() => setClearing(false)}>
      <div className={ui.form}><p>Remove local subjects, documents, conversations, sample connections, and memory preferences from this browser?</p>
        <div className={ui.formActions}><Button onClick={() => setClearing(false)}>Cancel</Button><Button variant="danger" onClick={clear}>Clear study data</Button></div>
      </div>
    </Dialog>}
  </div>;
}
