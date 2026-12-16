import type { Answer, Citation, Provider, WorkspaceState } from "@/services/workspace-types";

export const providers: Provider[] = [
  { id: "openai", name: "OpenAI", initial: "O", model: "GPT-4o mini", modelId: "gpt-4o-mini", capability: "Text questions and answers" },
  { id: "anthropic", name: "Anthropic", initial: "A", model: "Claude Haiku", modelId: "claude-haiku", capability: "Text questions and answers" },
  { id: "google", name: "Google Gemini", initial: "G", model: "Gemini Flash", modelId: "gemini-flash", capability: "Text questions and answers" },
  { id: "groq", name: "Groq", initial: "G", model: "Llama", modelId: "llama", capability: "Text questions and answers" },
];

const normalizationSources: Citation[] = [
  {
    id: "normalization-def", materialId: "dbms-unit", fileName: "DBMS_Unit3.pdf", page: 12,
    heading: "3. Normalization",
    excerpt: "Normalization organizes data to reduce redundancy and improve data integrity. First normal form requires each field to hold a single atomic value.",
    context: "It involves decomposing relations into smaller tables using functional dependencies.",
  },
  {
    id: "normalization-forms", materialId: "dbms-notes", fileName: "DBMS_Notes.pdf", page: 16,
    heading: "Functional dependencies",
    excerpt: "Second normal form requires non-key attributes to depend on the whole candidate key. Third normal form removes transitive dependencies of non-key attributes on keys.",
    context: "Check the dependencies between attributes before decomposing a relation.",
  },
];

export const normalization: Answer = {
  status: "partial",
  intro: { text: "Normalization organizes relational database tables to reduce redundancy and improve data integrity.", citations: ["normalization-def"] },
  heading: "Three normal forms",
  points: [
    { text: "1NF: Every field contains a single atomic value.", citations: ["normalization-def"] },
    { text: "2NF: Non-key attributes depend on the entire candidate key.", citations: ["normalization-forms"] },
    { text: "3NF: Removes transitive dependencies of non-key attributes on keys.", citations: ["normalization-forms"] },
  ],
  conclusion: "For example, separate student details and department information into related tables to avoid repeating department names.",
  notice: { title: "Missing information", detail: "Your materials do not cover BCNF. Upload an additional source to explore it." },
  sources: normalizationSources,
};

export const conflict: Answer = {
  status: "conflict",
  intro: { text: "The sample course documents give different requirements for this unit. The available evidence does not establish which document is authoritative." },
  heading: "What the sources say",
  points: [
    { text: "Course handout: Covers 1NF, 2NF and 3NF.", citations: ["course-scope"] },
    { text: "Revision notes: Also list BCNF as required.", citations: ["revision-scope"] },
  ],
  notice: { title: "Conflicting evidence", detail: "Check the current syllabus or add the official course outline before relying on either list." },
  sources: [
    { ...normalizationSources[0], id: "course-scope", page: 3, heading: "Unit 3 syllabus", excerpt: "Unit 3 covers first, second and third normal forms.", context: "Review functional dependencies and examples before attempting the exercise." },
    { ...normalizationSources[1], id: "revision-scope", page: 8, heading: "Revision checklist", excerpt: "Review first, second and third normal forms and Boyce–Codd normal form (BCNF).", context: "Use this checklist alongside the syllabus." },
  ],
};

const transactions: Answer = {
  status: "supported",
  intro: { text: "A transaction groups operations into a single unit. ACID describes atomicity, consistency, isolation and durability.", citations: ["acid"] },
  sources: [{
    id: "acid", materialId: "transactions", fileName: "Transaction_Management.pdf", page: 5,
    heading: "ACID properties",
    excerpt: "A transaction is a logical unit of work. Its four properties are atomicity, consistency, isolation and durability.",
    context: "A transfer between accounts is a common example of a transaction.",
  }],
};

const paging: Answer = {
  status: "supported",
  intro: { text: "When a page fault occurs and all frames are occupied, a replacement policy chooses a page to evict.", citations: ["paging"] },
  heading: "Common policies",
  points: [{ text: "FIFO evicts the oldest resident page. LRU evicts the least recently used page.", citations: ["paging"] }],
  sources: [{
    id: "paging", materialId: "os-memory", fileName: "OS_Memory.pdf", page: 21,
    heading: "Page replacement",
    excerpt: "FIFO removes the page loaded earliest. LRU removes the page whose most recent access was earliest.",
    context: "The system invokes page replacement when no free frame is available.",
  }],
};

export const suggestedQuestions: Record<string, string[]> = {
  dbms: ["Explain normalization and its types.", "How many normal forms are required in our unit?", "What are the ACID properties?"],
  os: ["How do page replacement algorithms work?"],
  networks: ["What is the difference between OSI and TCP/IP?"],
};

export const lessons = [
  { subjectId: "dbms", match: /normal form.*(required|unit)|conflict|syllabus/i, answer: conflict },
  { subjectId: "dbms", match: /normalization|normalisation|\b[123]nf\b/i, answer: normalization },
  { subjectId: "dbms", match: /\bacid\b|transaction/i, answer: transactions },
  { subjectId: "os", match: /page replacement|fifo|\blru\b/i, answer: paging },
];

export const initialWorkspace: WorkspaceState = {
  subjects: [
    { id: "dbms", name: "Database systems", description: "Normalization, transactions, indexing" },
    { id: "os", name: "Operating systems", description: "Processes and memory management" },
    { id: "networks", name: "Computer networks", description: "OSI and TCP/IP reference notes" },
  ],
  materials: [
    { id: "dbms-unit", subjectId: "dbms", name: "DBMS_Unit3.pdf", size: 1468006, pages: 18, status: "Ready" },
    { id: "dbms-notes", subjectId: "dbms", name: "DBMS_Notes.pdf", size: 880640, pages: 24, status: "Ready" },
    { id: "transactions", subjectId: "dbms", name: "Transaction_Management.pdf", size: 712704, pages: 15, status: "Ready" },
    { id: "dbms-worksheet", subjectId: "dbms", name: "DBMS_Worksheet.pdf", size: 368640, pages: 8, status: "Ready" },
    { id: "os-memory", subjectId: "os", name: "OS_Memory.pdf", size: 1887437, pages: 32, status: "Ready" },
    { id: "os-processes", subjectId: "os", name: "OS_Processes.pdf", size: 737280, pages: 18, status: "Ready" },
    { id: "network-unit", subjectId: "networks", name: "Networks_Unit2.pdf", size: 655360, status: "Processing" },
    { id: "scanned", subjectId: "networks", name: "Scanned_Notes.pdf", size: 2202009, status: "Failed", error: "No selectable text was found. OCR is unavailable in this preview." },
  ],
  conversations: [
    { id: "normalization", subjectId: "dbms", title: "Normalization and its types", date: "Today", turns: [{ id: "normalization-turn", question: "Explain normalization and its types.", modelId: "gpt-4o-mini", funding: "personal", answer: normalization }] },
    { id: "transactions", subjectId: "dbms", title: "Transactions & ACID", date: "Yesterday", turns: [{ id: "acid-turn", question: "What are the ACID properties?", modelId: "gpt-4o-mini", funding: "personal", answer: transactions }] },
    { id: "paging", subjectId: "os", title: "Page replacement algorithms", date: "2 days ago", turns: [{ id: "paging-turn", question: "How do page replacement algorithms work?", modelId: "gpt-4o-mini", funding: "personal", answer: paging }] },
    { id: "conflicting-evidence", subjectId: "dbms", title: "Conflicting course requirements", date: "2 days ago", turns: [{ id: "conflict-turn", question: "How many normal forms are required in our unit?", modelId: "gpt-4o-mini", funding: "personal", answer: conflict }] },
  ],
  connections: [{ providerId: "openai", ending: "4821", valid: true }],
  modelId: "gpt-4o-mini",
  memory: false,
  theme: "light",
  accounts: [
    { id: "account-1", name: "A. Kumar", email: "a.kumar@example.com", access: "Approved", grant: true },
    { id: "account-2", name: "N. Rao", email: "n.rao@example.com", access: "Pending", grant: false },
    { id: "account-3", name: "S. Sen", email: "s.sen@example.com", access: "Approved", grant: false },
    { id: "account-4", name: "M. Das", email: "m.das@example.com", access: "Pending", grant: false },
  ],
  sharedPolicy: "disabled",
  sharedConfigured: false,
  audit: [],
};
