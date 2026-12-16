"use client";

import { ArrowRight, Settings } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, Dialog, Empty } from "@/components/ui";
import { PageHeading, Section, Stat } from "@/features/library/structure";
import { limits, useWorkspace, workspace } from "@/services/workspace";
import type { DemoAccount, Policy } from "@/services/workspace-types";
import css from "@/styles/features/settings.module.css";
import layout from "@/styles/features/library.module.css";
import ui from "@/styles/ui/primitives.module.css";

const policies: Record<Policy, string> = {
  disabled: "Sharing is disabled",
  granted: "Granted accounts only",
  approved: "All approved accounts",
};

function UserEditor({ account, close }: { account: DemoAccount; close: () => void }) {
  const [access, setAccess] = useState(account.access);
  const [grant, setGrant] = useState(account.grant);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = access === "Approved" && grant;
    workspace.update((state) => ({
      ...state,
      accounts: state.accounts.map((item) => item.id === account.id ? { ...item, access, grant: next } : item),
      audit: [`Updated ${account.name} · ${access} · Shared grant ${next ? "enabled" : "disabled"}`, ...state.audit].slice(0, 30),
    }));
    close();
  }
  return <Dialog title={"Review " + account.name} onClose={close}>
    <form className={ui.form} onSubmit={save}>
      <label className={ui.field}>App access<select className={ui.control} value={access} onChange={(event) => setAccess(event.target.value as DemoAccount["access"])}>
        <option>Pending</option><option>Approved</option><option>Denied</option>
      </select></label>
      <label className={css.check}><input type="checkbox" checked={access === "Approved" && grant} disabled={access !== "Approved"} onChange={(event) => setGrant(event.target.checked)} /> Grant shared-model eligibility</label>
      <p className={ui.muted}>A grant also requires an enabled sharing policy and configured model.</p>
      <div className={ui.formActions}><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary">Save access</Button></div>
    </form>
  </Dialog>;
}

function PolicyEditor({ close }: { close: () => void }) {
  const { sharedPolicy, sharedConfigured } = useWorkspace();
  const [policy, setPolicy] = useState(sharedPolicy);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    workspace.update((state) => ({ ...state, sharedPolicy: policy, audit: [`Updated policy · ${policies[policy]}`, ...state.audit].slice(0, 30) }));
    close();
  }
  return <Dialog title="Access policy" onClose={close}>
    <form className={ui.form} onSubmit={save}>
      <label className={ui.field}>Shared-model policy
        <select className={ui.control} value={policy} onChange={(event) => setPolicy(event.target.value as Policy)}>
          <option value="disabled">Disabled</option><option value="granted" disabled={!sharedConfigured}>Granted accounts only</option><option value="approved" disabled={!sharedConfigured}>All approved accounts</option>
        </select>
      </label>
      {!sharedConfigured && <p className={ui.muted}>Configure a sample shared model before enabling sharing.</p>}
      <div className={ui.formActions}><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary">Save policy</Button></div>
    </form>
  </Dialog>;
}

export function Admin() {
  const { accounts, sharedPolicy, sharedConfigured, audit } = useWorkspace();
  const [panel, setPanel] = useState<"policy" | "model" | "limits" | null>(null);
  const [inspected, setInspected] = useState("");
  const account = accounts.find((item) => item.id === inspected);
  const counts = { approved: accounts.filter((item) => item.access === "Approved").length, pending: accounts.filter((item) => item.access === "Pending").length };
  function configure(enabled: boolean) {
    workspace.update((state) => ({
      ...state, sharedConfigured: enabled, sharedPolicy: enabled ? state.sharedPolicy : "disabled",
      audit: [enabled ? "Configured demo shared model" : "Removed demo shared model and disabled sharing", ...state.audit].slice(0, 30),
    }));
    setPanel(null);
  }
  return <div className={layout.page}>
    <PageHeading label="Administration / Demo access control" title={<>Manage <em>access.</em></>} description="Review fictional account approvals and shared-model permissions."
      action={<Button onClick={() => setPanel("policy")}><Settings /> Access policy</Button>} />
    <div className={layout.grid}>
      <Stat label="Approved accounts" value={String(counts.approved)} detail="Fictional account records" />
      <Stat label="Pending approvals" value={String(counts.pending)} detail="Awaiting review" />
      <Stat label="Shared-model access" value={sharedPolicy === "disabled" ? "Off" : "On"} detail={policies[sharedPolicy]} />
    </div>
    <Section title="Admin-funded model policy"><div className={css.panel}>
      <header className={css.panelHeading}><div><h3>{policies[sharedPolicy]}</h3><p>{sharedConfigured ? "A sample model is configured for this preview." : "Configure a sample shared model to preview enabling access."}</p></div><Badge tone={sharedPolicy === "disabled" ? undefined : "blue"}>{sharedPolicy === "disabled" ? "Disabled" : "Enabled"}</Badge></header>
      <div className={css.selection}><Button onClick={() => setPanel("model")}>Manage configuration</Button><Button onClick={() => setPanel("limits")}>Review limits</Button></div>
    </div></Section>
    <Section title="Accounts"><div className={layout.tableWrap}>
      <table className={layout.table} aria-label="Demo accounts">
        <thead><tr>{["Account", "App access", "Shared model", "Manage"].map((item) => <th key={item} scope="col">{item}</th>)}</tr></thead>
        <tbody>{accounts.map((item) => <tr key={item.id}>
          <td><strong>{item.name}</strong><small>{item.email}</small></td>
          <td data-label="App access"><Badge tone={item.access === "Approved" ? "success" : item.access === "Pending" ? "warning" : "failure"}>{item.access}</Badge></td>
          <td data-label="Shared model"><Badge tone={item.grant ? "blue" : undefined}>{item.grant ? "Granted" : "Not granted"}</Badge></td>
          <td><button type="button" className={ui.textButton} aria-label={`Review access for ${item.name}`} onClick={() => setInspected(item.id)}>Review access <ArrowRight /></button></td>
        </tr>)}</tbody>
      </table>
    </div></Section>
    <Section title="Activity">
      {audit.length ? <div className={css.panel}><ul className={css.audit}>{audit.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
        : <Empty title="No changes recorded" detail="Changes made in this admin preview appear here." />}
    </Section>
    {account && <UserEditor account={account} close={() => setInspected("")} />}
    {panel === "policy" && <PolicyEditor close={() => setPanel(null)} />}
    {panel === "model" && <Dialog title="Shared model configuration" onClose={() => setPanel(null)}>
      <div className={ui.form}><p>{sharedConfigured ? "A fictional shared model is currently configured." : "Configure a fictional shared model to preview the access controls."}</p>
        <div className={ui.formActions}><Button onClick={() => setPanel(null)}>Cancel</Button>
          <Button variant={sharedConfigured ? "danger" : "primary"} onClick={() => configure(!sharedConfigured)}>{sharedConfigured ? "Remove sample model" : "Configure sample model"}</Button>
        </div>
      </div>
    </Dialog>}
    {panel === "limits" && <Dialog title="Demo limits" onClose={() => setPanel(null)}>
      <div className={ui.form}><p>{limits.subjects} subjects, {limits.files} active PDFs (5 MB each), and {limits.chats} conversations per browser workspace.</p><p>Live provider quotas require backend integration.</p></div>
    </Dialog>}
  </div>;
}
