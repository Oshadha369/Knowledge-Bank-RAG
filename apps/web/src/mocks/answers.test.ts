import { describe, expect, it } from "vitest";
import { planAnswer, type ScopedDoc } from "./answers";

const doc = (
  id: string,
  name: string,
  sample: ScopedDoc["sample"],
  status: ScopedDoc["status"] = "ready",
): ScopedDoc => ({
  id,
  name,
  sample,
  status,
});
const biology = doc("bio", "Cell Biology Notes", "cell-biology");
const economics = doc("eco", "Microeconomics Summary", "microeconomics");

const plan = (question: string, docs: ScopedDoc[], explicit = true, variant = 0) =>
  planAnswer({ question, docs, explicit, variant });

describe("planAnswer", () => {
  it("cites the book whose passage matches the question", () => {
    const result = plan("What is osmosis?", [biology, economics]);
    expect(result.citations.map((c) => c.document_id)).toEqual(["bio"]);
    expect(result.citations[0]?.page).toBe(2);
  });

  it("says which mentioned book had nothing about the question", () => {
    const text = plan("What is osmosis?", [biology, economics])
      .paragraphs.map((p) => p.text)
      .join("\n");
    expect(text).toContain("couldn't find anything about this in **Microeconomics Summary**");
  });

  it("numbers citations in the order they appear and marks them in the text", () => {
    const result = plan("Compare supply, demand and osmosis", [biology, economics]);
    expect(result.citations.map((c) => c.index)).toEqual([1, 2]);
    for (const citation of result.citations) {
      expect(result.paragraphs.some((p) => p.text.includes(`[${citation.index}]`))).toBe(true);
    }
  });

  it("answers a general question from the first passages", () => {
    expect(plan("Give me an overview", [biology], false).citations).toHaveLength(1);
  });

  it("says it cannot find an unrelated answer, without citations", () => {
    const result = plan("What is the capital of Peru?", [biology, economics], false);
    expect(result.citations).toEqual([]);
    expect(result.paragraphs[0]?.text).toContain("couldn't find the answer");
  });

  it("can be forced to not find anything", () => {
    const result = planAnswer({
      question: "What is osmosis?",
      docs: [biology],
      explicit: true,
      variant: 0,
      forceNotFound: true,
    });
    expect(result.citations).toEqual([]);
  });

  it("tells the user when a mentioned book is not ready", () => {
    const pending = doc("p", "Chapter 5", "microeconomics", "processing");
    const result = plan("What is osmosis?", [biology, pending]);
    expect(result.paragraphs.map((p) => p.text).join("\n")).toContain(
      "**Chapter 5** is still being prepared",
    );
  });

  it("explains when nothing is ready", () => {
    const pending = doc("p", "Chapter 5", "microeconomics", "processing");
    expect(plan("anything", [pending]).paragraphs[0]?.text).toContain("isn't ready");
    expect(plan("anything", [], false).paragraphs[0]?.text).toContain(
      "don't have any finished books",
    );
  });

  it("is honest about uploaded files it cannot read", () => {
    const uploaded = doc("u", "My Upload", null);
    const result = plan("hello there", [uploaded]);
    expect(result.citations[0]).toMatchObject({ document_id: "u", page: 1, quote: null });
    expect(result.paragraphs[1]?.text).toContain("cannot read uploaded files yet");
  });

  it("words a regenerated answer differently", () => {
    expect(plan("What is osmosis?", [biology], true, 0).paragraphs[0]?.text).not.toBe(
      plan("What is osmosis?", [biology], true, 1).paragraphs[0]?.text,
    );
  });
});
