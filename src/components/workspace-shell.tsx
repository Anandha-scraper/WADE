"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, ChevronDown, FileText, Folder, Home, Menu, MessageSquare, Plus, Settings, Shield, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { subjectHref } from "@/services/routes";
import { modelName, useWorkspace, workspace } from "@/services/workspace";
import { Brand } from "./brand";
import { Button, ButtonLink, Dialog, Empty } from "./ui";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/layout/workspace.module.css";

const navigation = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/vaults", label: "Vaults", icon: Folder },
  { href: "/chats", label: "Chats", icon: MessageSquare },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/settings/models", label: "AI settings", icon: SlidersHorizontal },
  { href: "/usage", label: "Usage", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/admin", label: "Admin", icon: Shield },
];

function currentItem(path: string, href: string) {
  if (href === "/chats") return path === href || path === "/chat" || path.startsWith("/chat/");
  if (href === "/vaults" && path === "/subjects") return true;
  if (href === "/settings") return path === href;
  return path === href || path.startsWith(href + "/");
}

function SidebarContent({ path, admin, close }: { path: string; admin: boolean; close?: () => void }) {
  const { subjects, materials } = useWorkspace();
  return (
    <div className={css.sidebarContent}>
      <ButtonLink href="/chat" variant="primary"><Plus /> New conversation</ButtonLink>
      <nav aria-label="Workspace" className={css.navGroup}>
        <p className={ui.eyebrow}>Workspace</p>
        {navigation.filter(({ href }) => href !== "/admin" || admin).map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} onClick={close} className={css.navItem} aria-current={currentItem(path, href) ? "page" : undefined}><Icon />{label}</Link>
        ))}
      </nav>
      {subjects.length > 0 && (
        <nav aria-label="Your vaults" className={css.navGroup}>
          <p className={ui.eyebrow}>Your vaults</p>
          {subjects.map((subject) => {
            const href = subjectHref(subject.id);
            const count = materials.filter(({ subjectId }) => subjectId === subject.id).length;
            return <Link key={subject.id} href={href} onClick={close} className={css.navItem} aria-current={path === href ? "page" : undefined}>
              <Folder />{subject.name}<small>{count}</small>
            </Link>;
          })}
        </nav>
      )}
    </div>
  );
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const { personal, policy, email, isAdmin, theme, status, error } = useWorkspace();
  const [signOutError, setSignOutError] = useState("");
  const [panel, setPanel] = useState<{ type: "menu" | "account"; path: string } | null>(null);
  useEffect(() => {
    if (status === "signed-out") router.replace("/");
  }, [router, status]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = frame.current;
    if (!viewport || !element) return;
    // iOS can resize only the visual viewport when the onscreen keyboard opens.
    const resize = () => {
      const keyboard = viewport.scale === 1 && viewport.height < window.innerHeight - 80;
      if (keyboard) element.style.setProperty("--workspace-height", Math.floor(viewport.height) + "px");
      else element.style.removeProperty("--workspace-height");
    };
    viewport.addEventListener("resize", resize);
    resize();
    return () => viewport.removeEventListener("resize", resize);
  }, [status]);
  const currentPanel = panel?.path === path ? panel.type : null;
  const model = personal?.model ?? (policy.open ? policy.model : null);
  const crumb = navigation.find((item) => currentItem(path, item.href))?.label;
  const close = () => setPanel(null);
  async function signOut() {
    try {
      await workspace.signOut();
      router.replace("/");
    } catch (failure) {
      setSignOutError(failure instanceof Error ? failure.message : "Could not sign out.");
    }
  }

  if (status !== "ready") return <main id="main-content">
    {status === "loading" || status === "signed-out" ? <p role="status">{status === "loading" ? "Loading workspace…" : "Returning to WADE…"}</p> :
      <Empty title="Workspace unavailable" detail={error ?? "Continue with your Google account to open WADE."}>
        <ButtonLink href="/sign-in" variant="primary">Sign in with Google</ButtonLink>
        <Button onClick={() => void workspace.refresh()}>Retry</Button>
      </Empty>}
  </main>;

  return (
    <div ref={frame} className={css.frame} data-theme={theme}>
      <header className={css.topbar}>
        <div className={css.topStart}><Brand href="/home" className={css.brand} dark={theme === "dark"} /><span className={css.crumb}>Workspace{crumb ? " / " + crumb : ""}</span></div>
        <div className={css.topEnd}>
          <Link href="/settings/models" aria-label="AI settings and selected model" className={css.model}>
            <span className={css.dot} />{model ? modelName(model) : "Choose model"}<ChevronDown />
          </Link>
          <button className={css.avatarButton} type="button" aria-label="Your account" aria-haspopup="dialog" onClick={() => setPanel({ type: "account", path })}><span className={css.avatar}>{email.at(0)?.toUpperCase()}</span></button>
        </div>
      </header>
      <div className={css.body}>
        <aside className={css.sidebar}>
          <SidebarContent path={path} admin={isAdmin} />
          <footer className={css.sideFooter}><p><strong>Study workspace</strong><br />Your PDFs and conversations</p></footer>
        </aside>
        <main id="main-content" tabIndex={-1} className={css.main} key={path}>{error && <p role="status" className={ui.muted}>{error} Showing previously loaded data.</p>}{children}</main>
      </div>
      <nav className={css.mobileNav} aria-label="Quick navigation">
        {navigation.slice(0, 3).map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={currentItem(path, href) ? "page" : undefined}><Icon />{label}</Link>)}
        <button type="button" onClick={() => setPanel({ type: "menu", path })} aria-haspopup="dialog"><Menu />Menu</button>
      </nav>
      {currentPanel === "menu" && <Dialog title="Workspace menu" sheet onClose={close}><SidebarContent path={path} admin={isAdmin} close={close} /></Dialog>}
      {currentPanel === "account" && (
        <Dialog title="Your account" sheet onClose={close}>
          <p className={ui.muted}>{email}</p>
          {signOutError && <p role="alert">{signOutError}</p>}
          <nav aria-label="Account" className={css.accountLinks}>
            <Link href="/settings" onClick={close}>Account settings</Link>
            {isAdmin && <Link href="/admin" onClick={close}>Admin settings</Link>}
            <Button onClick={() => { void signOut(); }}>Sign out</Button>
          </nav>
        </Dialog>
      )}
    </div>
  );
}
