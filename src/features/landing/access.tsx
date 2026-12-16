"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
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
  const attempted = useRef(false);
  const signIn = useCallback(async () => {
    setBusy(true);
    setError("");
    try { await workspace.signIn(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Sign-in failed."); setBusy(false); }
  }, []);

  useEffect(() => {
    if (state.status === "ready") {
      router.replace("/home");
      return;
    }
    if (!callback && configured && state.status === "signed-out" && !attempted.current) {
      attempted.current = true;
      void signIn();
    }
  }, [callback, router, signIn, state.status]);

  return <>
    <LandingHeader />
    <main className={`${css.auth} ${css.authRedirect}`} id="main-content" aria-busy={busy}>
      <Mark size={36} />
      <p className={ui.eyebrow}>WADE access</p>
      <h1>{callback && state.status === "signed-out" ? "Sign-in was not completed." : error ? "Google sign-in paused." : callback ? "Opening your workspace." : "Taking you to Google."}</h1>
      <p>{callback && state.status === "loading" ? "Completing Google sign-in…" : configured ? "Choose your Google account to open your private study workspace." : "Google sign-in is not configured for this deployment."}</p>
      {(error || state.error) && <p role="alert">{error || state.error}</p>}
      {(!configured || error || state.status === "unavailable" || (callback && state.status === "signed-out")) && <Button variant="primary" disabled={busy || !configured} onClick={() => void signIn()}>Try Google sign-in again</Button>}
      <Link href="/" className={ui.textButton}>Back to WADE</Link>
    </main>
  </>;
}
