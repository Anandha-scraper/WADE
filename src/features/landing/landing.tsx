import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, FileText } from "lucide-react";
import { Brand, Mark } from "@/components/brand";
import { Badge, ButtonLink, Notice } from "@/components/ui";
import { demoEnabled } from "@/services/config";
import ui from "@/styles/ui/primitives.module.css";
import css from "@/styles/features/landing.module.css";

function LandingHeader({ showNav = false }: { showNav?: boolean }) {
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

function AnswerPreview() {
  return (
    <article className={css.preview} aria-label="Sample WADE answer">
      <div className={css.previewTop}><span className={ui.eyebrow}>DBMS / Study session 03</span><Badge tone="blue">Example</Badge></div>
      <p className={css.question}>Explain normalization in simple terms.</p>
      <div className={css.answerLabel}><Mark /><strong>WADE</strong><Badge tone="warning">Partially supported</Badge></div>
      <p className={css.answer}>Normalization reduces redundant data and helps maintain data integrity.<sup>1</sup></p>
      <Notice title="Missing information">BCNF is not covered by the sample material.</Notice>
      <div className={css.source}>
        <span className={ui.square}><FileText /></span>
        <div><strong>DBMS_Unit3.pdf</strong><small>Page 12 · Citation 01</small></div>
        {demoEnabled && <Link className={ui.textButton} href="/chat/normalization?source=normalization-def">View source <ArrowUpRight /></Link>}
      </div>
    </article>
  );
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
              {demoEnabled && <Link href="/home" className={ui.textButton}>Explore the demo <ArrowUpRight /></Link>}
            </div>
            <p className={css.hint}>Organize your materials and return to your study sessions.</p>
          </div>
          <AnswerPreview />
        </section>
        <section id="workflow" className={css.steps} aria-label="How WADE works">
          <article className={css.step}><span>01 / MATERIAL</span><h2>Bring your notes.</h2><p>Organize text-based PDFs by subject and follow their processing status.</p></article>
          <article className={css.step}><span>02 / EVIDENCE</span><h2>Ask with context.</h2><p>Ask a question within a subject to focus the search on its material.</p></article>
          <article className={css.step}><span>03 / ANSWER</span><h2>Read with clarity.</h2><p>Follow citations back to the page or see where the evidence runs short.</p></article>
        </section>
        <section aria-label="Evidence, models and privacy" className={css.features}>
          <article id="evidence"><h2>Follow the evidence.</h2><p>Open the cited page and highlighted excerpt beside your answer. If passages conflict or leave a gap, WADE surfaces the issue so you can decide what to trust.</p></article>
          <article id="models"><h2>Choose your model.</h2><p>The planned workspace supports personal provider credentials and administrator-funded access where granted. Model availability depends on the provider and account.</p></article>
          <article><h2>Know what’s shared.</h2><p>In a connected workspace, the selected AI provider may receive your question and relevant excerpts. The demo uses example passages and keeps changes in this browser.</p></article>
        </section>
        <section className={css.lastCall}>
          <div><h2>Start with a study question.</h2><p>Open a sample conversation and see how WADE presents its evidence.</p></div>
          {demoEnabled ? <ButtonLink href="/chat/normalization" variant="primary">Open sample conversation <ArrowUpRight /></ButtonLink> : <ButtonLink href="/sign-in">See sign-in status <ArrowDown /></ButtonLink>}
        </section>
        <footer className={css.footer}><span>WADE · Warp Augmented Data Engine</span><a href="#workflow">How it works</a></footer>
      </main>
    </>
  );
}

export function AccessPage({ status = "sign-in" }: { status?: "sign-in" | "pending" | "denied" }) {
  const copy = {
    "sign-in": { title: "Sign in to WADE", detail: "WADE uses Google sign-in. Google OAuth is unavailable in this frontend preview." },
    pending: { title: "Access request pending", detail: "An administrator must approve workspace access before you can open your materials." },
    denied: { title: "Workspace access unavailable", detail: "This account’s access request has been denied or revoked. Contact your workspace administrator." },
  }[status];
  return (
    <>
      <LandingHeader />
      <main className={css.auth} id="main-content">
        <Mark size={40} />
        <span className={ui.eyebrow}>WADE access{status !== "sign-in" ? " · Example state" : ""}</span>
        <h1>{copy.title}</h1><p>{copy.detail}</p>
        {demoEnabled && <ButtonLink href="/home" variant="primary">Open demo workspace <ArrowRight /></ButtonLink>}
        <nav aria-label="Access links">
          <Link href="/" className={ui.textButton}>Back to WADE</Link>
          {status === "sign-in" && demoEnabled && <>
            <Link href="/pending" className={ui.textButton}>Pending example</Link>
            <Link href="/denied" className={ui.textButton}>Denied example</Link>
          </>}
          {status !== "sign-in" && <Link href="/sign-in" className={ui.textButton}>Sign-in status</Link>}
        </nav>
      </main>
    </>
  );
}
