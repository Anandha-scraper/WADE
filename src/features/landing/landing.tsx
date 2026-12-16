import { ArrowRight, FileText, KeyRound, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/brand";
import { ButtonLink } from "@/components/ui";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/landing.module.css";

export function LandingHeader({ showNav = false }: { showNav?: boolean }) {
  return (
    <header className={css.header}>
      <Brand className={css.brand} />
      {showNav && <div className={css.headerRight}>
        <nav aria-label="Product"><a href="#workflow">How it works</a><a href="#evidence">Evidence</a><a href="#models">Model choice</a></nav>
        <ButtonLink href="/sign-in" variant="primary">Sign in with Google</ButtonLink>
      </div>}
    </header>
  );
}

function WorkspaceFeatures() {
  return <article className={css.preview} aria-labelledby="workspace-features">
    <p className={ui.eyebrow}>Inside your workspace</p>
    <h2 id="workspace-features">Your documents, your research.</h2>
    <div className={css.source}><span className={ui.square}><FileText /></span><div><strong>Private vault library</strong><small>Organize text-based PDFs across vaults.</small></div></div>
    <div className={css.source}><span className={ui.square}><KeyRound /></span><div><strong>Choose who funds your answers</strong><small>Use your provider key or the shared model when open.</small></div></div>
    <div className={css.source}><span className={ui.square}><ShieldCheck /></span><div><strong>Evidence you can inspect</strong><small>Follow a citation back to the relevant PDF page.</small></div></div>
  </article>;
}

export function Landing() {
  return (
    <>
      <LandingHeader showNav />
      <main className={css.landing} id="main-content">
        <section className={css.hero} aria-labelledby="landing-title">
          <div>
            <p className={ui.eyebrow}>A study workspace built around evidence</p>
            <h1 id="landing-title">Understand,<br /><em>not just remember.</em></h1>
            <p className={css.lede}>Turn your course PDFs into source-linked answers. See what your material says, what it misses, and where sources disagree.</p>
            <div className={css.actions}>
              <ButtonLink href="/sign-in" variant="primary"><ArrowRight /> Continue with Google</ButtonLink>
            </div>
            <p className={css.hint}>Organize your materials and return to your study sessions.</p>
          </div>
          <WorkspaceFeatures />
        </section>
        <section id="workflow" className={css.steps} aria-label="How WADE works">
          <article className={css.step}><span>01 / MATERIAL</span><h2>Bring your notes.</h2><p>Organize text-based PDFs by vault and follow their processing status.</p></article>
          <article className={css.step}><span>02 / EVIDENCE</span><h2>Ask with context.</h2><p>Ask a question within a vault to focus the search on its material.</p></article>
          <article className={css.step}><span>03 / ANSWER</span><h2>Read with clarity.</h2><p>Follow citations back to the page or see where the evidence runs short.</p></article>
        </section>
        <section aria-label="Evidence, models and privacy" className={css.features}>
          <article id="evidence"><h2>Follow the evidence.</h2><p>Open the cited page and highlighted excerpt beside your answer. If passages conflict or leave a gap, WADE surfaces the issue so you can decide what to trust.</p></article>
          <article id="models"><h2>Choose your model.</h2><p>Use your own provider key or choose the administrator-funded model when shared access is open.</p></article>
          <article><h2>Know what’s shared.</h2><p>When you ask a question, your selected provider may receive the question and relevant excerpts from your PDFs.</p></article>
        </section>
        <section className={css.lastCall}>
          <div><h2>Start with a study question.</h2><p>Sign in to create a vault and add a PDF.</p></div>
          <ButtonLink href="/sign-in" variant="primary">Open your workspace <ArrowRight /></ButtonLink>
        </section>
        <footer className={css.footer}><span>WADE · Warp Augmented Data Engine</span><a href="#workflow">How it works</a></footer>
      </main>
    </>
  );
}
