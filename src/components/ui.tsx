"use client";

import Link from "next/link";
import { Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import css from "@/styles/ui/primitives.module.css";

type Variant = "primary" | "danger";
export function Button({ variant, className, type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...props} type={type} className={[css.button, variant && css[variant], className].filter(Boolean).join(" ")} />;
}

export function ButtonLink({ href, variant, children, className }: { href: string; variant?: Variant; children: ReactNode; className?: string }) {
  return <Link href={href} className={[css.button, variant && css[variant], className].filter(Boolean).join(" ")}>{children}</Link>;
}

export function IconButton({ label, className, type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button {...props} type={type} aria-label={label} title={label} className={[css.iconButton, className].filter(Boolean).join(" ")} />;
}

export function Badge({ children, tone }: { children: ReactNode; tone?: "blue" | "success" | "warning" | "failure" }) {
  return <span className={[css.badge, tone && css[tone]].filter(Boolean).join(" ")}>{children}</span>;
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <div className={css.notice}><TriangleAlert aria-hidden="true" /><div><strong>{title}</strong><p>{children}</p></div></div>;
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className={css.search}><Search aria-hidden="true" /><input type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

export function Empty({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return <div className={css.empty}><h2>{title}</h2><p>{detail}</p>{children}</div>;
}

export function Dialog({ title, children, onClose, sheet }: { title: string; children: ReactNode; onClose: () => void; sheet?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={titleId} className={[css.dialog, sheet && css.sheet].filter(Boolean).join(" ")}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={css.dialogBody}>
        <header className={css.dialogHeader}><h2 id={titleId}>{title}</h2><IconButton label="Close dialog" onClick={onClose}><X /></IconButton></header>
        {children}
      </div>
    </dialog>
  );
}
