import { initialWorkspace } from "@/mocks/fixtures";

// The seed routes have static pages. Browser-created records use the exported index pages.
export function conversationHref(id: string) {
  const value = encodeURIComponent(id);
  return initialWorkspace.conversations.some((item) => item.id === id)
    ? "/chat/" + value
    : "/chat?conversation=" + value;
}

export function subjectHref(id: string) {
  const value = encodeURIComponent(id);
  return initialWorkspace.subjects.some((item) => item.id === id)
    ? "/subjects/" + value
    : "/subjects?subject=" + value;
}
