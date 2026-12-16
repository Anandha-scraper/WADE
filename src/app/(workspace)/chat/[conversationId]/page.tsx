import { Suspense } from "react";
import { ConversationRoute } from "@/features/chat/conversation";
import { initialWorkspace } from "@/mocks/fixtures";

export function generateStaticParams() {
  return initialWorkspace.conversations.map(({ id }) => ({ conversationId: id }));
}

export default async function Page({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  return <Suspense fallback={<p role="status">Loading study session…</p>}><ConversationRoute conversationId={conversationId} /></Suspense>;
}
