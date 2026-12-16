import { initialWorkspace, lessons } from "./fixtures";
import type { Answer, WorkspaceAdapter, WorkspaceState } from "@/services/workspace-types";

const storageKey = "wade-demo-workspace-v1";
let current: WorkspaceState | undefined;
const listeners = new Set<() => void>();

function read(): WorkspaceState {
  try {
    const saved = window.localStorage.getItem(storageKey);
    return saved ? JSON.parse(saved) as WorkspaceState : initialWorkspace;
  } catch {
    return initialWorkspace;
  }
}

function emit() {
  listeners.forEach((listener) => listener());
}

function sync(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) {
    current = read();
    emit();
  }
}

export const workspaceDemo: WorkspaceAdapter = {
  getSnapshot() {
    return current ??= read();
  },
  getInitialSnapshot() {
    return initialWorkspace;
  },
  subscribe(listener) {
    if (!listeners.size) window.addEventListener("storage", sync);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) window.removeEventListener("storage", sync);
    };
  },
  update(change) {
    current = change(this.getSnapshot());
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(current));
    } catch {
      // Keep the current tab usable if browser storage is blocked or full.
    }
    emit();
  },
  answer(question, subjectId, materials) {
    const lesson = lessons.find((item) => item.subjectId === subjectId && item.match.test(question));
    const sourcesReady = lesson?.answer.sources.every((source) =>
      materials.some((file) => file.id === source.materialId && file.subjectId === subjectId && file.status === "Ready"),
    );
    if (lesson && sourcesReady) return lesson.answer;

    const answer: Answer = {
      status: "insufficient",
      intro: { text: "There is no matching evidence for this question in the available sample excerpts." },
      notice: { title: "Insufficient evidence", detail: "Try a suggested question or review the study materials for this subject." },
      sources: [],
    };
    return answer;
  },
};
