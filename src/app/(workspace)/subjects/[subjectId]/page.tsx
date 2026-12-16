import { SubjectDetail } from "@/features/library/study";

export default async function Page({ params }: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = await params;
  return <SubjectDetail id={subjectId} />;
}
