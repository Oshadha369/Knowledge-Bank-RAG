import type { components } from "@knowledge-bank/api-types";
import { fullText, planAnswer, type ScopedDoc } from "../answers";
import { SAMPLE_DOCS, type SampleKey } from "../sample-docs/content";
import { buildPdf, layoutDocument, lineRect } from "../sample-docs/pdf-writer";
import { DB_VERSION, type DocumentRow, type MockDb } from "./types";

type Schemas = components["schemas"];

const DAY = 24 * 60 * 60 * 1000;
export const MOCK_USER_ID = seedId(1);

/** Ids that never change, so tests and bookmarks can rely on them. */
export function seedId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export const SEED = {
  shelves: { biology: seedId(10), economics: seedId(11), history: seedId(12), study: seedId(13) },
  documents: {
    cellBiology: seedId(20),
    cellSlides: seedId(21),
    microeconomics: seedId(22),
    economicsChapter: seedId(23),
    worldHistory: seedId(24),
    scannedHandout: seedId(25),
    studyGuide: seedId(26),
  },
  chats: { osmosis: seedId(40), economics: seedId(41) },
} as const;

const pdfSize = (key: SampleKey) => buildPdf(SAMPLE_DOCS[key]).length;
const pageCount = (key: SampleKey) => SAMPLE_DOCS[key].pages.length;

export function createEmptyDb(): MockDb {
  return {
    version: DB_VERSION,
    profile: {
      id: MOCK_USER_ID,
      email: "reader@example.com",
      display_name: null,
      created_at: new Date().toISOString(),
    },
    shelves: [],
    documents: [],
    highlights: [],
    bookmarks: [],
    notes: [],
    readingStates: {},
    chats: [],
    messages: [],
    questionTimes: [],
  };
}

/** Highlight rectangles for the first line on a page that contains `fragment`. */
function highlightFor(key: SampleKey, page: number, fragment: string) {
  const lines = layoutDocument(SAMPLE_DOCS[key])[page - 1] ?? [];
  const line = lines.find((candidate) => candidate.text.includes(fragment));
  if (!line) throw new Error(`Seed highlight: "${fragment}" not found on page ${page} of ${key}`);
  return { rects: [lineRect(line)], text_excerpt: line.text };
}

export function createSeedDb(now = Date.now()): MockDb {
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const db = createEmptyDb();
  db.profile = {
    id: MOCK_USER_ID,
    email: "reader@example.com",
    display_name: "Sam Reader",
    created_at: iso(-30 * DAY),
  };

  const shelf = (
    id: string,
    name: string,
    color: Schemas["ShelfColor"],
    icon: Schemas["ShelfIcon"],
    position: number,
  ) => ({
    id,
    name,
    color,
    icon,
    position,
    created_at: iso(-20 * DAY),
    updated_at: iso(-20 * DAY),
  });
  db.shelves = [
    shelf(SEED.shelves.biology, "Biology", "green", "flask-conical", 0),
    shelf(SEED.shelves.economics, "Economics", "blue", "calculator", 1),
    shelf(SEED.shelves.history, "History", "orange", "landmark", 2),
    shelf(SEED.shelves.study, "Study Skills", "purple", "graduation-cap", 3),
  ];

  const doc = (
    id: string,
    shelf_id: string,
    name: string,
    original_filename: string,
    mime_type: string,
    sample: SampleKey | null,
    createdDaysAgo: number,
    extra: Partial<DocumentRow> = {},
  ): DocumentRow => ({
    id,
    shelf_id,
    name,
    original_filename,
    mime_type,
    size_bytes: sample ? pdfSize(sample) : 1_200_000,
    status: "ready",
    error_message: null,
    page_count: sample ? pageCount(sample) : null,
    created_at: iso(-createdDaysAgo * DAY),
    updated_at: iso(-createdDaysAgo * DAY),
    sample,
    ready_at: null,
    will_fail: false,
    final_page_count: null,
    ...extra,
  });
  const PDF = "application/pdf";
  const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  db.documents = [
    doc(
      SEED.documents.cellBiology,
      SEED.shelves.biology,
      "Cell Biology Notes",
      "cell-biology-notes.pdf",
      PDF,
      "cell-biology",
      14,
    ),
    doc(
      SEED.documents.cellSlides,
      SEED.shelves.biology,
      "Cell Biology Lecture Slides",
      "cells-lecture.pptx",
      PPTX,
      "cell-biology",
      10,
      {
        size_bytes: 2_400_000,
      },
    ),
    doc(
      SEED.documents.microeconomics,
      SEED.shelves.economics,
      "Microeconomics Summary",
      "microeconomics-summary.pdf",
      PDF,
      "microeconomics",
      9,
    ),
    doc(
      SEED.documents.economicsChapter,
      SEED.shelves.economics,
      "Economics Chapter 5",
      "economics-chapter-5.docx",
      DOCX,
      "microeconomics",
      0,
      {
        size_bytes: 860_000,
        status: "processing",
        page_count: null,
        ready_at: now + 45_000,
        final_page_count: pageCount("microeconomics"),
      },
    ),
    doc(
      SEED.documents.worldHistory,
      SEED.shelves.history,
      "World History Overview",
      "world-history-overview.pdf",
      PDF,
      "world-history",
      6,
    ),
    doc(
      SEED.documents.scannedHandout,
      SEED.shelves.history,
      "Scanned Handout",
      "scanned-handout.pdf",
      PDF,
      null,
      2,
      {
        size_bytes: 8_900_000,
        status: "failed",
        error_message: "We couldn't read the text in this file. Try uploading a clearer copy.",
      },
    ),
    doc(
      SEED.documents.studyGuide,
      SEED.shelves.study,
      "Study Skills Guide",
      "study-skills-guide.docx",
      DOCX,
      "study-guide",
      4,
      {
        size_bytes: 310_000,
      },
    ),
  ];

  const highlight = (
    id: number,
    document_id: string,
    key: SampleKey,
    page: number,
    fragment: string,
    color: Schemas["HighlightColor"],
    note: string | null,
  ) => ({
    id: seedId(id),
    document_id,
    page,
    ...highlightFor(key, page, fragment),
    color,
    note,
    created_at: iso(-5 * DAY),
    updated_at: iso(-5 * DAY),
  });
  db.highlights = [
    highlight(
      50,
      SEED.documents.cellBiology,
      "cell-biology",
      2,
      "Osmosis is the movement",
      "yellow",
      "Exam question",
    ),
    highlight(
      51,
      SEED.documents.cellBiology,
      "cell-biology",
      3,
      "Active transport moves",
      "green",
      null,
    ),
    highlight(
      52,
      SEED.documents.microeconomics,
      "microeconomics",
      2,
      "The market price settles",
      "blue",
      null,
    ),
  ];

  db.bookmarks = [
    {
      id: seedId(60),
      document_id: SEED.documents.cellBiology,
      page: 2,
      label: "Osmosis definition",
      created_at: iso(-5 * DAY),
    },
    {
      id: seedId(61),
      document_id: SEED.documents.microeconomics,
      page: 2,
      label: null,
      created_at: iso(-4 * DAY),
    },
  ];

  db.notes = [
    {
      id: seedId(70),
      document_id: null,
      title: "Exam on Friday",
      content: "Revise cell transport and supply and demand.",
      created_at: iso(-3 * DAY),
      updated_at: iso(-3 * DAY),
    },
    {
      id: seedId(71),
      document_id: SEED.documents.cellBiology,
      title: null,
      content: "Ask the teacher why plant cells do not burst in pure water.",
      created_at: iso(-2 * DAY),
      updated_at: iso(-2 * DAY),
    },
  ];

  db.readingStates = {
    [SEED.documents.cellBiology]: {
      last_page: 2,
      zoom: 1,
      zoom_mode: "custom",
      updated_at: iso(-1 * DAY),
    },
  };

  // Two conversations whose answers come from the same planner the live mock uses.
  const scoped = (id: string): ScopedDoc => {
    const row = db.documents.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`Seed conversation: unknown document ${id}`);
    return { id: row.id, name: row.name, sample: row.sample, status: row.status };
  };
  const conversation = (
    chatId: string,
    title: string,
    startId: number,
    daysAgo: number,
    question: string,
    mentioned: string[],
  ) => {
    const plan = planAnswer({ question, docs: mentioned.map(scoped), explicit: true, variant: 0 });
    const when = iso(-daysAgo * DAY);
    db.chats.push({ id: chatId, title, created_at: when, updated_at: when });
    db.messages.push(
      {
        id: seedId(startId),
        chat_id: chatId,
        role: "user",
        content: question,
        citations: [],
        mentioned_document_ids: mentioned,
        incomplete: false,
        created_at: when,
      },
      {
        id: seedId(startId + 1),
        chat_id: chatId,
        role: "assistant",
        content: fullText(plan),
        citations: plan.citations.map((citation) => ({ ...citation, document_available: true })),
        mentioned_document_ids: [],
        incomplete: false,
        created_at: when,
      },
    );
  };
  conversation(SEED.chats.osmosis, "Osmosis questions", 80, 3, "What is osmosis?", [
    SEED.documents.cellBiology,
  ]);
  conversation(
    SEED.chats.economics,
    "Economics revision",
    82,
    1,
    "How is the market price decided?",
    [SEED.documents.microeconomics],
  );
  db.questionTimes = [];
  return db;
}
