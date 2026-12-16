"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Empty } from "@/components/ui";
import { PageHeading } from "@/features/library/structure";
import { modelName, openAIModels, useWorkspace, workspace, type Account } from "@/services/workspace";
import css from "@/styles/features/settings.module.css";
import layout from "@/styles/features/library.module.css";
import ui from "@/styles/ui/primitives.module.css";

function PolicyEditor() {
  const { policy, limits } = useWorkspace();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const data = {
      revision: Number(fields.get("revision")), open: fields.get("open") === "on",
      subjects: Number(fields.get("subjects")), files: Number(fields.get("files")), fileMB: Number(fields.get("fileMB")),
      accountDaily: Number(fields.get("accountDaily")), globalDaily: Number(fields.get("globalDaily")),
    };
    setBusy(true);
    try { await workspace.mutate("limits", data); setStatus("Access and workspace limits saved."); }
    catch (failure) { setStatus(failure instanceof Error ? failure.message : "Could not save changes."); }
    finally { setBusy(false); }
  }

  return <div className={css.panel}>
    <form key={policy.revision} className={ui.form} onSubmit={save}>
      <input type="hidden" name="revision" defaultValue={policy.revision} />
      <label className={css.check}><input name="open" type="checkbox" defaultChecked={policy.open} disabled={!policy.model || busy} /> Open shared model to all Google-signed-in users</label>
      {!policy.model && <p>Configure a shared OpenAI model to open access.</p>}
      <div className={css.two}>
        <NumberField name="subjects" label="Subjects per workspace" value={limits.subjects} max={50} />
        <NumberField name="files" label="PDFs per workspace" value={limits.files} max={100} />
        <NumberField name="fileMB" label="Maximum PDF size (MB)" value={limits.fileBytes / 1048576} max={20} />
        <NumberField name="accountDaily" label="Shared requests per account per UTC day" value={policy.accountDaily} max={500} />
        <NumberField name="globalDaily" label="Shared requests across WADE per UTC day" value={policy.globalDaily} max={5000} />
      </div>
      <p>Lower limits apply to new activity. Existing workspace material remains available.</p>
      <div><Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save access and limits"}</Button></div>
    </form>
    {status && <p role="status">{status}</p>}
  </div>;
}

function NumberField({ name, label, value, max }: { name: string; label: string; value: number; max: number }) {
  return <label className={ui.field}>{label}<input className={ui.control} name={name} type="number" min={1} max={max} defaultValue={value} required /></label>;
}

export function KeyEditor({ funding }: { funding: "personal" | "shared" }) {
  const { personal, policy } = useWorkspace();
  const connection = funding === "personal" ? personal : policy.model ? { model: policy.model, ending: policy.ending } : null;
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setStatus("Validating the OpenAI key and model…");
    try {
      await workspace.mutate("key_save", { funding, key: data.get("key"), model: data.get("model") });
      form.reset();
      setStatus("OpenAI connection saved.");
    } catch (failure) { setStatus(failure instanceof Error ? failure.message : "Could not save this key."); }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    try { await workspace.mutate("key_remove", { funding }); setStatus("OpenAI connection removed."); }
    catch (failure) { setStatus(failure instanceof Error ? failure.message : "Could not remove this key."); }
    finally { setBusy(false); }
  }
  return <div className={`${css.panel} ${css.textStack}`}>
    {connection ? <p><Badge tone="success">Connected</Badge> {modelName(connection.model)} · Key ending in {connection.ending}</p> : <p>No OpenAI connection configured.</p>}
    <form className={ui.form} onSubmit={save}>
      <label className={ui.field}>OpenAI API key<input className={ui.control} type="password" name="key" autoComplete="off" spellCheck={false} maxLength={400} required /></label>
      <label className={ui.field}>Model<select key={connection?.model} className={ui.control} name="model" defaultValue={connection?.model ?? openAIModels[0].id}>
        {openAIModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select></label>
      <p>Saving validates the connection with a short OpenAI request.</p>
      <div className={css.selection}>
        <Button type="submit" variant="primary" disabled={busy}>{connection ? "Replace key and model" : "Validate and save"}</Button>
        {connection && <Button onClick={() => void remove()} disabled={busy}>Remove connection</Button>}
      </div>
    </form>
    {status && <p role="status">{status}</p>}
  </div>;
}

function Accounts() {
  const [page, setPage] = useState(0);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [state, setState] = useState("loading");
  useEffect(() => {
    let active = true;
    workspace.accounts(page * 50).then((rows) => {
      if (active) { setAccounts(rows); setState("ready"); }
    }, (error: Error) => { if (active) setState(error.message); });
    return () => { active = false; };
  }, [page]);

  if (state === "loading") return <p role="status">Loading sign-in history…</p>;
  if (state !== "ready") return <p role="alert">{state}</p>;
  return <>
    {accounts.length ? <div className={layout.tableWrap}><table className={layout.table} aria-label="Google account history">
      <thead><tr><th scope="col">Google account</th><th scope="col">Last sign-in</th><th scope="col">Most recent model</th><th scope="col">Funding source</th></tr></thead>
      <tbody>{accounts.map((account) => <tr key={account.id}>
        <td><strong>{account.email}</strong>{account.is_admin && <small>Administrator</small>}</td>
        <td data-label="Last sign-in">{new Date(account.last_sign_in_at).toLocaleString()}</td>
        <td data-label="Most recent model">{account.model ?? "No requests yet"}</td>
        <td data-label="Funding source">{account.funding === "shared" ? "Admin-provided" : account.funding === "personal" ? "Personal key" : "—"}</td>
      </tr>)}</tbody>
    </table></div> : <Empty title="No accounts on this page" detail="Google sign-ins appear here after account registration." />}
    <div className={css.selection}>
      <Button disabled={page === 0} onClick={() => { setState("loading"); setPage(page - 1); }}>Previous page</Button>
      <Button disabled={accounts.length < 50} onClick={() => { setState("loading"); setPage(page + 1); }}>Next page</Button>
    </div>
  </>;
}

export function Admin() {
  const { isAdmin, policy } = useWorkspace();
  if (!isAdmin) return <div className={layout.page}><Empty title="Administrator access required" detail="This area is available to the WADE administrator." /></div>;
  return <div className={`${layout.page} ${css.adminPage}`}>
    <PageHeading label="Administration" title="Access and limits" description="Manage the shared model, workspace limits, and Google sign-in history." />
    <div className={css.adminGrid}>
      <section className={`${css.panel} ${css.adminSummary}`} aria-labelledby="admin-model-access">
        <p className={ui.eyebrow}>Access overview</p>
        <h2 id="admin-model-access">Model access</h2>
        <div className={css.adminAccessRow}><span><strong>Personal key</strong><small>Available to every signed-in account</small></span><Badge tone="success">Available</Badge></div>
        <div className={css.adminAccessRow}><span><strong>Admin-funded model</strong><small>{policy.model ? modelName(policy.model) : "No model configured"}</small></span><Badge tone={policy.open ? "success" : "warning"}>{policy.open ? "Open" : "Closed"}</Badge></div>
      </section>
      <section className={css.adminGroup} aria-labelledby="admin-shared-connection">
        <header className={css.adminGroupHead}><p className={ui.eyebrow}>Administrator control</p><h2 id="admin-shared-connection">Shared OpenAI connection</h2></header>
        <KeyEditor funding="shared" />
      </section>
      <section className={`${css.adminGroup} ${css.adminWide}`} aria-labelledby="admin-workspace-limits">
        <header className={css.adminGroupHead}><p className={ui.eyebrow}>Workspace policy</p><h2 id="admin-workspace-limits">Limits and sharing</h2></header>
        <PolicyEditor />
      </section>
      <section className={`${css.adminGroup} ${css.adminWide}`} aria-labelledby="admin-account-history">
        <header className={css.adminGroupHead}><p className={ui.eyebrow}>Recent activity</p><h2 id="admin-account-history">Google account history</h2></header>
        <Accounts />
      </section>
    </div>
  </div>;
}
