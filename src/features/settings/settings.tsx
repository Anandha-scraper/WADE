"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, LogOut, Shield } from "lucide-react";
import { Badge, Button, ButtonLink, Dialog } from "@/components/ui";
import { KeyEditor } from "@/features/admin/admin";
import { PageHeading, Section, Stat } from "@/features/library/structure";
import { formatSize, modelName, useWorkspace, workspace } from "@/services/workspace";
import ui from "@/styles/ui/primitives.module.css";
import layout from "@/styles/features/library.module.css";
import css from "@/styles/features/settings.module.css";

export function ModelSettings() {
  const { policy } = useWorkspace();
  return <div className={layout.page}>
    <PageHeading label="Preferences / AI settings" title={<>Choose your <em>model.</em></>} description="Select your funding source when you send a question." />
    <Section title="Personal AI connection"><KeyEditor funding="personal" /></Section>
    <Section title="Admin-funded model">
      <div className={css.panel}>
        <Badge tone={policy.open ? "success" : undefined}>{policy.open ? "Open to signed-in accounts" : "Closed"}</Badge>
        {policy.open && policy.model && <p>{modelName(policy.model)} · Subject to the shared daily limits.</p>}
      </div>
    </Section>
  </div>;
}

export function Usage() {
  const { materials, subjects, conversations, limits } = useWorkspace();
  const storage = materials.reduce((sum, file) => sum + file.size, 0);
  return <div className={layout.page}>
    <PageHeading label="Account / Usage" title={<>Workspace <em>usage.</em></>} description="Review your workspace limits and stored PDFs." />
    <div className={layout.grid}>
      <Stat label="Vaults" value={`${subjects.length} / ${limits.subjects}`} detail="Vault folders" progress={{ value: subjects.length, max: limits.subjects }} />
      <Stat label="Documents" value={`${materials.length} / ${limits.files}`} detail={`${formatSize(storage)} stored · ${formatSize(limits.fileBytes)} per PDF`} progress={{ value: materials.length, max: limits.files }} />
      <Stat label="Conversations" value={`${conversations.length} / ${limits.chats}`} detail="Saved study sessions" progress={{ value: conversations.length, max: limits.chats }} />
    </div>
  </div>;
}

export function AccountSettings() {
  const router = useRouter();
  const { theme, isAdmin, email } = useWorkspace();
  const [clearing, setClearing] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(operation: () => Promise<unknown>) {
    setBusy(true);
    setStatus("");
    try { await operation(); }
    catch (failure) { setStatus(failure instanceof Error ? failure.message : "Could not complete the request."); }
    finally { setBusy(false); }
  }
  return <div className={layout.page}>
    <PageHeading label="Account / Preferences" title={<>Make it <em>yours.</em></>} description={email}
      action={<Button disabled={busy} onClick={() => act(async () => { await workspace.signOut(); router.replace("/"); })}><LogOut /> Sign out</Button>} />
    {status && <p role="status">{status}</p>}
    <section className={css.panel}>
      <h2>Appearance</h2>
      <label className={ui.field}>Theme<select className={ui.control} value={theme} disabled={busy} onChange={(event) => {
        const value = event.target.value;
        void act(() => workspace.mutate("theme", { theme: value }));
      }}><option value="light">Light · Paper</option><option value="dark">Dark</option></select></label>
    </section>
    <Section title="Data and privacy"><div className={`${css.panel} ${css.textStack}`}>
      <p>Your documents and conversations are private to your workspace. When you ask a question, your selected provider receives your question and the passages needed to answer it.</p>
      <div><Button variant="danger" onClick={() => setClearing(true)}>Clear study data</Button></div>
    </div></Section>
    {isAdmin && <Section title="Administration"><ButtonLink href="/admin"><Shield /> Admin settings</ButtonLink></Section>}
    <Section title="Model access"><Link className={ui.textButton} href="/settings/models">AI settings <ArrowRight /></Link></Section>
    {clearing && <Dialog title="Clear study data?" onClose={() => { if (!busy) setClearing(false); }}>
      <div className={ui.form}><p>Remove your vaults, PDFs, conversations, and personal AI connection?</p>
        {status && <p role="alert">{status}</p>}
        <div className={ui.formActions}><Button onClick={() => setClearing(false)} disabled={busy}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => act(async () => {
            await workspace.mutate("workspace_clear");
            setClearing(false);
            setStatus("Study data cleared.");
          })}>Clear study data</Button></div>
      </div>
    </Dialog>}
  </div>;
}
