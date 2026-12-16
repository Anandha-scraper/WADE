import { Documents } from "@/features/library/documents";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { subject, file, upload } = await searchParams;
  const subjectId = typeof subject === "string" ? subject : undefined;
  const fileId = typeof file === "string" ? file : undefined;
  return <Documents key={JSON.stringify([subjectId, fileId, upload])} subject={subjectId} fileId={fileId} upload={upload === "1"} />;
}
