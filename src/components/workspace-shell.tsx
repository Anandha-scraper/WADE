"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, ChevronDown, FileText, Folder, Home, Menu, MessageSquare, Plus, Settings, Shield, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { providers } from "@/mocks/fixtures";
import { subjectHref } from "@/services/demo-routes";
import { updateDemoUploads, useWorkspace } from "@/services/workspace";
import { Brand } from "./brand";
import { ButtonLink, Dialog } from "./ui";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/layout/workspace.module.css";

const navigation = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/subjects", label: "Subjects", icon: Folder },
  { href: "/chats", label: "Chats", icon: MessageSquare },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/settings/models", label: "AI settings", icon: SlidersHorizontal },
  { href: "/usage", label: "Usage", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/admin", label: "Admin", icon: Shield },
];

function currentItem(path: string, href: string) {
  if (href === "/chats") return path === href || path === "/chat" || path.startsWith("/chat/");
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
        <nav aria-label="Your subjects" className={css.navGroup}>
          <p className={ui.eyebrow}>Your subjects</p>
          {subjects.map((subject) => {
            const href = subjectHref(subject.id);
            const count = materials.filter(({ subjectId }) => subjectId === subject.id).length;
            return <Link key={subject.id} href={href} onClick={close} className={css.navItem} aria-current={path === href ? "page" : undefined}>
              <Folder />{subject.id === "dbms" ? "DBMS" : subject.name}<small>{count}</small>
            </Link>;
          })}
        </nav>
      )}
    </div>
  );
}

export function WorkspaceShell({ children, adminPreview }: { children: ReactNode; adminPreview: boolean }) {
  const path = usePathname();
  const frame = useRef<HTMLDivElement>(null);
  const { modelId, connections, theme, materials } = useWorkspace();
  const uploading = materials.some((file) => file.demoUploadStarted !== undefined);
  const [panel, setPanel] = useState<{ type: "menu" | "account"; path: string } | null>(null);
  useEffect(() => {
    if (!uploading) return;
    updateDemoUploads();
    const timer = window.setInterval(updateDemoUploads, 350);
    return () => window.clearInterval(timer);
  }, [uploading]);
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
  }, []);
  const currentPanel = panel?.path === path ? panel.type : null;
  const model = providers.find((item) => item.modelId === modelId);
  const connected = model && connections.some((item) => item.providerId === model.id && item.valid);
  const crumb = navigation.find((item) => currentItem(path, item.href))?.label;
  const isAdmin = adminPreview && path.startsWith("/admin");
  const close = () => setPanel(null);

  return (
    <div ref={frame} className={css.frame} data-theme={theme}>
      <header className={css.topbar}>
        <div className={css.topStart}><Brand href="/home" className={css.brand} dark={theme === "dark"} /><span className={css.crumb}>Workspace{crumb ? " / " + crumb : ""}</span></div>
        <div className={css.topEnd}>
          <Link href="/settings/models" aria-label="AI settings and selected model" className={css.model}>
            <span className={css.dot} />{connected ? model.model : "Choose model"}<ChevronDown />
          </Link>
          <button className={css.avatarButton} type="button" aria-label="Demo account" aria-haspopup="dialog" onClick={() => setPanel({ type: "account", path })}><span className={css.avatar}>A</span></button>
        </div>
      </header>
      <div className={css.body}>
        <aside className={css.sidebar}>
          <SidebarContent path={path} admin={isAdmin} />
          <footer className={css.sideFooter}><p><strong>Demo workspace</strong><br />Sample sources · Browser-local changes</p></footer>
        </aside>
        <main id="main-content" tabIndex={-1} className={css.main} key={path}>{children}</main>
      </div>
      <nav className={css.mobileNav} aria-label="Quick navigation">
        {navigation.slice(0, 3).map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={currentItem(path, href) ? "page" : undefined}><Icon />{label}</Link>)}
        <button type="button" onClick={() => setPanel({ type: "menu", path })} aria-haspopup="dialog"><Menu />Menu</button>
      </nav>
      {currentPanel === "menu" && <Dialog title="Workspace menu" sheet onClose={close}><SidebarContent path={path} admin={isAdmin} close={close} /></Dialog>}
      {currentPanel === "account" && (
        <Dialog title="Demo account" sheet onClose={close}>
          <p className={ui.muted}>You’re exploring a sample workspace. Changes are stored in this browser.</p>
          <nav aria-label="Account" className={css.accountLinks}>
            <Link href="/settings" onClick={close}>Account settings</Link>
            {adminPreview && <Link href="/admin" onClick={close}>Open fictional admin preview</Link>}
            <Link href="/" onClick={close}>Exit demo</Link>
          </nav>
        </Dialog>
      )}
    </div>
  );
}
