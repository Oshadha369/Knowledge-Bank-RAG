import { PASSAGES, type Passage, type SampleKey } from "./sample-docs/content";

/** What the mock assistant needs to know about a document in scope. */
export interface ScopedDoc {
  id: string;
  name: string;
  sample: SampleKey | null;
  status: "uploading" | "processing" | "ready" | "failed";
}

export interface PlannedCitation {
  index: number;
  document_id: string;
  document_name: string;
  page: number;
  quote: string | null;
}

export interface AnswerParagraph {
  text: string;
  citation?: PlannedCitation;
}

export interface AnswerPlan {
  paragraphs: AnswerParagraph[];
  citations: PlannedCitation[];
}

const INTROS = [
  "Here is what I found in your books.",
  "Based on your documents:",
  "Here's what your books say.",
];

const GENERAL_QUESTION =
  /\b(summar\w*|overview|explain|main|compare|key points|tell me|what is in)\b/i;
const MIN_WORD = 4;

/** Marker phrases that make the mock misbehave on purpose. They are removed before matching. */
export const SCENARIO_MARKER = /\[\[(\w+)\]\]/g;

// Words that only make sense after an earlier question.
const FOLLOW_UP =
  /^\s*(and\b|also\b|why\b|what about\b|how about\b|tell me more|more\b|go on\b|explain (it|that|more))/i;

/** The real server rewrites a follow-up using the conversation; the mock borrows the earlier words. */
export function withContext(question: string, previous: string | undefined): string {
  return previous && FOLLOW_UP.test(question) ? `${previous} ${question}` : question;
}

export function stripMarkers(text: string): string {
  return text.replace(SCENARIO_MARKER, " ");
}

function words(text: string): Set<string> {
  const found = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return new Set(found.filter((word) => word.length >= MIN_WORD));
}

function overlap(question: Set<string>, passage: Passage): number {
  const passageWords = words(`${passage.quote} ${passage.summary}`);
  let score = 0;
  for (const word of question) if (passageWords.has(word)) score += 1;
  return score;
}

function uploadedPassage(doc: ScopedDoc): { passage: Passage | null; summary: string } {
  return {
    passage: null,
    summary: `**${doc.name}** is on your shelf, but this preview assistant cannot read uploaded files yet. Real answers arrive with the backend.`,
  };
}

interface Candidate {
  doc: ScopedDoc;
  score: number;
  passage: Passage | null;
  summary: string;
}

function bestFor(doc: ScopedDoc, question: Set<string>, general: boolean): Candidate | null {
  if (doc.sample === null) return { doc, score: 1, ...uploadedPassage(doc) };
  const passages = PASSAGES.filter((passage) => passage.doc === doc.sample);
  const ranked = passages
    .map((passage) => ({ passage, score: overlap(question, passage) }))
    .sort((a, b) => b.score - a.score || a.passage.page - b.passage.page);
  const best = ranked[0];
  if (!best) return null;
  const score = best.score > 0 ? best.score : general ? 0.5 : 0;
  if (score === 0) return null;
  return { doc, score, passage: best.passage, summary: best.passage.summary };
}

/**
 * Builds a scripted answer. It matches the question's words against a few prepared passages,
 * so it demonstrates the interface (citations, mentions, not-found) and nothing more.
 */
export function planAnswer(args: {
  question: string;
  docs: ScopedDoc[];
  /** True when the user mentioned documents with @. */
  explicit: boolean;
  /** Changes the wording, so a regenerated answer looks different. */
  variant: number;
  forceNotFound?: boolean;
}): AnswerPlan {
  const { question, docs, explicit, variant, forceNotFound = false } = args;
  const ready = docs.filter((doc) => doc.status === "ready");
  const notReady = docs.filter((doc) => doc.status !== "ready");

  if (ready.length === 0) {
    const text =
      explicit && notReady.length > 0
        ? `I can't use ${list(notReady.map((doc) => `**${doc.name}**`))} yet, because ${notReady.length === 1 ? "it isn't" : "they aren't"} ready. Try again once ${notReady.length === 1 ? "it shows" : "they show"} as Ready.`
        : "You don't have any finished books to ask about yet. Add a book to a shelf and wait until it shows as Ready.";
    return { paragraphs: [{ text }], citations: [] };
  }

  const questionWords = words(stripMarkers(question));
  const general = GENERAL_QUESTION.test(stripMarkers(question));
  const candidates = forceNotFound
    ? []
    : ready
        .map((doc) => bestFor(doc, questionWords, general))
        .filter((candidate): candidate is Candidate => candidate !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

  if (candidates.length === 0) {
    return {
      paragraphs: [
        {
          text: "I couldn't find the answer to that in your books. Try mentioning a specific book with @, or ask about something your documents cover.",
        },
      ],
      citations: [],
    };
  }

  const paragraphs: AnswerParagraph[] = [
    { text: INTROS[variant % INTROS.length] ?? "Here is what I found in your books." },
  ];
  const citations: PlannedCitation[] = [];
  candidates.forEach((candidate, position) => {
    const citation: PlannedCitation = {
      index: position + 1,
      document_id: candidate.doc.id,
      document_name: candidate.doc.name,
      page: candidate.passage?.page ?? 1,
      quote: candidate.passage?.quote ?? null,
    };
    citations.push(citation);
    const lead = candidate.passage ? `**${candidate.doc.name}** (page ${citation.page}): ` : "";
    paragraphs.push({ text: `${lead}${candidate.summary} [${citation.index}]`, citation });
  });

  if (explicit) {
    const used = new Set(candidates.map((candidate) => candidate.doc.id));
    const missing = ready.filter((doc) => !used.has(doc.id));
    if (missing.length > 0) {
      paragraphs.push({
        text: `I couldn't find anything about this in ${list(missing.map((doc) => `**${doc.name}**`))}.`,
      });
    }
    if (notReady.length > 0) {
      paragraphs.push({
        text: `${list(notReady.map((doc) => `**${doc.name}**`))} ${notReady.length === 1 ? "is" : "are"} still being prepared, so I couldn't use ${notReady.length === 1 ? "it" : "them"}.`,
      });
    }
  }
  return { paragraphs, citations };
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function fullText(plan: AnswerPlan): string {
  return plan.paragraphs.map((paragraph) => paragraph.text).join("\n\n");
}
