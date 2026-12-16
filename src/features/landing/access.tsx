"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui";
import { LandingHeader } from "./landing";
import { configured, useWorkspace, workspace } from "@/services/workspace";
import css from "@/styles/features/landing.module.css";
import ui from "@/styles/ui/primitives.module.css";

export function AccessPage({ callback = false }: { callback?: boolean }) {
  const state = useWorkspace();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (state.status === "ready") router.replace("/home");
  }, [router, state.status]);

  async function signIn() {
    setBusy(true);
    setError("");
    try { await workspace.signIn(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Sign-in failed."); setBusy(false); }
  }

  return <>
    <LandingHeader />
    <main className={css.auth} id="main-content">
      <Mark size={40} />
      <p className={ui.eyebrow}>WADE access</p>
      <h1>Sign in to WADE</h1>
      <p>{callback && state.status === "loading" ? "Completing Google sign-in…" : "Continue with Google to open your private study workspace."}</p>
      {(error || state.error) && <p role="alert">{error || state.error}</p>}
      <Button variant="primary" disabled={busy || !configured || state.status === "loading"} onClick={signIn}>Continue with Google</Button>
      <Link href="/" className={ui.textButton}>Back to WADE</Link>
    </main>
  </>;
}
