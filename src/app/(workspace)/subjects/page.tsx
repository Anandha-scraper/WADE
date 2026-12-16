import { Suspense } from "react";
import { SubjectsRoute } from "@/features/library/study";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading subjects…</p>}><SubjectsRoute /></Suspense>;
}
