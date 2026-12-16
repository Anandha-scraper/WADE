import type { ReactNode } from "react";
import css from "@/styles/features/library.module.css";
import ui from "@/styles/ui/primitives.module.css";

export function PageHeading({ label, title, description, action }: { label: string; title: ReactNode; description: string; action?: ReactNode }) {
  return <header className={css.heading}>
    <div><p className={ui.eyebrow}>{label}</p><h1>{title}</h1><p>{description}</p></div>
    {action}
  </header>;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={css.section}><header className={css.sectionHead}><h2>{title}</h2>{action}</header>{children}</section>;
}

export function Stat({ label, value, detail, progress }: { label: string; value: string; detail: string; progress?: { value: number; max: number } }) {
  return <div className={css.card}>
    <span className={ui.eyebrow}>{label}</span><strong className={css.stat}>{value}</strong><p>{detail}</p>
    {progress && <progress className={css.bar} aria-label={label} value={progress.value} max={progress.max} />}
  </div>;
}
