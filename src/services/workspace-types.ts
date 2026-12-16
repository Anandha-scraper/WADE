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
