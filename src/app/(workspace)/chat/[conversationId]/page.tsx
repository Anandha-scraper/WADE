import { Conversation } from "@/features/chat/conversation";

export default async function Page({ params, searchParams }: {
  params: Promise<{ conversationId: string }>;
  searchParams: Promise<{ source?: string | string[] }>;
}) {
  const { conversationId } = await params;
  const { source } = await searchParams;
  const citation = typeof source === "string" ? source : undefined;
  return <Conversation key={JSON.stringify([conversationId, citation])} id={conversationId} initialSource={citation} />;
}
