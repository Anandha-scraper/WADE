import { Conversation } from "@/features/chat/conversation";

export default async function Page({ searchParams }: { searchParams: Promise<{ subject?: string | string[] }> }) {
  const { subject } = await searchParams;
  const id = typeof subject === "string" ? subject : undefined;
  return <Conversation key={id ?? "new"} initialSubject={id} />;
}
