import { SubjectDetail } from "@/features/library/study";
import { initialWorkspace } from "@/mocks/fixtures";

export function generateStaticParams() {
  return initialWorkspace.subjects.map(({ id }) => ({ subjectId: id }));
}

export default async function Page({ params }: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = await params;
  return <SubjectDetail id={subjectId} />;
}
