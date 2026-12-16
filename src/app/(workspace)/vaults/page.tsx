import { Suspense } from "react";
import { VaultsRoute } from "@/features/library/study";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading vaults…</p>}><VaultsRoute /></Suspense>;
}
