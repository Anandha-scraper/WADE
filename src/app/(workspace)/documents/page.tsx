import { Suspense } from "react";
import { DocumentsRoute } from "@/features/library/documents";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading documents…</p>}><DocumentsRoute /></Suspense>;
}
