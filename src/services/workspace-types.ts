export type Subject = { id: string; name: string; description: string };
export type MaterialStatus = "Uploading" | "Queued" | "Processing" | "Ready" | "Failed";
export type Material = {
  id: string;
  name: string;
  subjectId: string;
  size: number;
  pages?: number;
  status: MaterialStatus;
  error?: string;
  demoUploadStarted?: number;
};

export type Citation = {
  id: string;
  materialId: string;
  fileName: string;
  page: number;
  heading: string;
  excerpt: string;
  context: string;
};

export type Passage = { text: string; citations?: string[] };
export type Answer = {
  status: "supported" | "partial" | "conflict" | "insufficient";
  intro: Passage;
  heading?: string;
  points?: Passage[];
  conclusion?: string;
  notice?: { title: string; detail: string };
  sources: Citation[];
};
export type Turn = {
  id: string;
  question: string;
  modelId: string;
  funding: "personal" | "shared";
  answer: Answer;
  flagged?: boolean;
};
export type Conversation = {
  id: string;
  subjectId: string;
  title: string;
  date: string;
  turns: Turn[];
  saved?: boolean;
};
export type Provider = {
  id: string;
  name: string;
  initial: string;
  model: string;
  modelId: string;
  capability: string;
};
export type Connection = { providerId: string; ending: string; valid: boolean };
export type DemoAccount = {
  id: string;
  name: string;
  email: string;
  access: "Approved" | "Pending" | "Denied";
  grant: boolean;
};
export type Policy = "disabled" | "granted" | "approved";
export type WorkspaceState = {
  subjects: Subject[];
  materials: Material[];
  conversations: Conversation[];
  connections: Connection[];
  modelId: string;
  memory: boolean;
  theme: "light" | "dark";
  accounts: DemoAccount[];
  sharedPolicy: Policy;
  sharedConfigured: boolean;
  audit: string[];
};

export interface WorkspaceAdapter {
  getSnapshot(): WorkspaceState;
  getInitialSnapshot(): WorkspaceState;
  subscribe(listener: () => void): () => void;
  update(change: (state: WorkspaceState) => WorkspaceState): void;
  answer(question: string, subjectId: string, materials: Material[]): Answer;
}
