"use client";

import { useSyncExternalStore } from "react";
import { workspaceDemo } from "@/mocks/workspace";
import type { MaterialStatus } from "./workspace-types";

// Workspace routes are enabled by the server only for the explicit demo mode.
export const workspace = workspaceDemo;
export const useWorkspace = () => useSyncExternalStore(
  workspace.subscribe, workspace.getSnapshot, workspace.getInitialSnapshot,
);

export const limits = { subjects: 3, files: 10, fileBytes: 5 * 1024 * 1024, chats: 50 };

export function formatSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function updateDemoUploads() {
  const { materials } = workspace.getSnapshot();
  const now = Date.now();
  const changed = materials.map((file) => {
    if (file.demoUploadStarted === undefined) return file;
    const elapsed = now - file.demoUploadStarted;
    const status: MaterialStatus = elapsed < 450 ? "Uploading" : elapsed < 950 ? "Queued" : elapsed < 1900 ? "Processing" : "Ready";
    if (status === file.status) return file;
    return { ...file, status, demoUploadStarted: status === "Ready" ? undefined : file.demoUploadStarted };
  });
  if (changed.some((file, index) => file !== materials[index])) {
    workspace.update((state) => ({ ...state, materials: changed }));
  }
}
