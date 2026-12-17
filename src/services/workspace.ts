"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import { useEffect, useSyncExternalStore } from "react";
import type { Conversation, Material, Subject } from "./workspace-types";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && publishableKey);
const client = url && publishableKey ? createClient(url, publishableKey, {
  auth: { flowType: "pkce", detectSessionInUrl: true },
}) : null;

const modelLabels: Record<string, string> = {
  "gpt-4.1-mini": "OpenAI · GPT-4.1 mini",
  "gpt-4.1-nano": "OpenAI · GPT-4.1 nano",
  "gpt-4o-mini": "OpenAI · GPT-4o mini",
  "claude-haiku-4-5": "Anthropic · Claude Haiku 4.5",
  "gemini-3.1-flash-lite": "Google · Gemini 3.1 Flash-Lite",
  "openai/gpt-oss-20b": "Groq · GPT-OSS 20B",
  "llama-3.3-70b-versatile": "Groq · Llama 3.3 70B",
  "llama-3.1-8b-instant": "Groq · Llama 3.1 8B",
};
export const modelName = (id: string) => modelLabels[id] ?? id;

export type Funding = "personal" | "shared";
export type Connection = { model: string; ending: string };
export type Account = { id: string; email: string; is_admin: boolean; last_sign_in_at: string; model: string | null; funding: Funding | null };
export type Policy = { revision: number; accountDaily: number; globalDaily: number; open: boolean; model: string | null; ending: string | null };
type Limits = { subjects: number; files: number; fileBytes: number; chats: number };
type Workspace = {
  email: string;
  isAdmin: boolean;
  serverIndex?: boolean;
  subjects: Subject[];
  materials: Material[];
  conversations: Conversation[];
  theme: "light" | "dark";
  personal: Connection | null;
  policy: Policy;
  limits: Limits;
};
type State = Workspace & { status: "loading" | "signed-out" | "ready" | "unavailable"; error?: string };
const empty: State = {
  status: "loading", email: "", isAdmin: false, subjects: [], materials: [], conversations: [],
  theme: "light", personal: null, policy: { revision: 0, accountDaily: 5, globalDaily: 50, open: false, model: null, ending: null },
  limits: { subjects: 3, files: 10, fileBytes: 5 * 1048576, chats: 50 },
};
let state = empty;
let session: Session | null = null;
let initialized = false;
let loadId = 0;
const listeners = new Set<() => void>();
let refreshTimer: number | undefined;

function publish(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    refreshTimer = window.setInterval(reloadVisible, 30000);
    window.addEventListener("online", reloadVisible);
    document.addEventListener("visibilitychange", reloadVisible);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearInterval(refreshTimer);
      window.removeEventListener("online", reloadVisible);
      document.removeEventListener("visibilitychange", reloadVisible);
    }
  };
}

async function request<T>(data: Record<string, unknown> | File, options: { signal?: AbortSignal; query?: URLSearchParams } = {}) {
  const authenticated = await client?.auth.getSession();
  const accessToken = authenticated?.data.session?.access_token;
  if (!accessToken) throw new Error("Sign in with Google to continue.");
  const endpoint = `${url}/functions/v1/wade${options.query ? "?" + options.query : ""}`;
  const file = data instanceof File;
  const response = await fetch(endpoint, {
    method: "POST", signal: options.signal,
    headers: { Authorization: `Bearer ${accessToken}`, apikey: publishableKey!, "Content-Type": file ? "application/pdf" : "application/json" },
    body: file ? data : JSON.stringify(data),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.error) {
    throw new Error(result?.error ?? (response.status === 401 ? "Your session has expired. Sign in again." : "WADE is unavailable. Try again."));
  }
  return result.data as T;
}

async function refresh() {
  const userId = session?.user.id;
  if (!userId) return;
  const id = ++loadId;
  try {
    const next = await request<Workspace>({ action: "load" });
    if (id === loadId && userId === session?.user.id) publish({ ...next, status: "ready" });
  } catch (error) {
    if (id !== loadId || userId !== session?.user.id) return;
    publish({ ...state, status: state.status === "ready" ? "ready" : "unavailable",
      error: error instanceof Error ? error.message : "WADE is unavailable." });
  }
}

let backgroundRefresh: Promise<void> | undefined;
function reloadVisible() {
  if (!document.hidden && navigator.onLine && listeners.size && !backgroundRefresh) {
    backgroundRefresh = refresh().finally(() => { backgroundRefresh = undefined; });
  }
}

function initialize() {
  if (initialized) return;
  initialized = true;
  if (!client) {
    publish({ ...empty, status: "unavailable", error: "WADE sign-in is not configured." });
    return;
  }
  client.auth.onAuthStateChange((event, next) => {
    const changed = session?.user.id !== next?.user.id;
    session = next;
    if (!next) {
      ++loadId;
      publish({ ...empty, status: "signed-out" });
    } else if (changed || event === "INITIAL_SESSION") {
      publish(empty);
      window.setTimeout(() => { void refresh(); });
    }
  });
}

export function useWorkspace() {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => empty);
  useEffect(initialize, []);
  return snapshot;
}

export const workspace = {
  refresh,
  async signIn() {
    if (!client) throw new Error("Google sign-in is not configured.");
    const { error } = await client.auth.signInWithOAuth({ provider: "google", options: {
      redirectTo: window.location.origin + "/auth/callback",
      queryParams: { prompt: "select_account" },
    } });
    if (error) throw new Error(error.message);
  },
  async signOut() {
    const { error } = await client!.auth.signOut({ scope: "local" });
    if (error) throw new Error(error.message);
  },
  async mutate<T = unknown>(action: string, input: Record<string, unknown> = {}) {
    const result = await request<T>({ ...input, action });
    await refresh();
    return result;
  },
  getChat: (id: string, signal?: AbortSignal) => request<Conversation>({ action: "chat", id }, { signal }),
  ask: (input: { subjectId: string; chatId?: string; question: string; model: string; funding: Funding }, signal: AbortSignal) =>
    request<{ chatId: string; turnId: string; conversation: Conversation }>({ action: "ask", ...input }, { signal }),
  accounts: (offset: number) => request<Account[]>({ action: "accounts", offset }),
  async fileUrl(id: string) {
    const { signedUrl } = await request<{ signedUrl: string }>({ action: "file_url", id });
    return signedUrl;
  },
  async upload(file: File, subject: string, replacement?: string) {
    const query = new URLSearchParams({ upload: "1", subject, name: file.name });
    if (replacement) query.set("replacement", replacement);
    const result = await request<{ id: string; serverIndex?: boolean }>(file, { query });
    await refresh();
    return result;
  },
};

export function formatSize(bytes: number) {
  if (bytes === 0) return "0 KB";
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(date));
}
