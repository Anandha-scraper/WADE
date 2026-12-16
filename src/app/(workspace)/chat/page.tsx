import { Suspense } from "react";
import { ConversationRoute } from "@/features/chat/conversation";

export default function Page() {
  return <Suspense fallback={<p role="status">Loading study session…</p>}><ConversationRoute /></Suspense>;
}
