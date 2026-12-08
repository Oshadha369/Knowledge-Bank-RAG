import { describe, expect, it } from "vitest";
import { SseParser, type SseMessage } from "./parser";

function parseAll(chunks: string[]): SseMessage[] {
  const parser = new SseParser();
  return chunks.flatMap((chunk) => parser.feed(chunk));
}

describe("SseParser", () => {
  it("parses a named event with JSON data", () => {
    expect(parseAll(['event: token\ndata: {"text":"Hi"}\n\n'])).toEqual([
      { event: "token", data: '{"text":"Hi"}' },
    ]);
  });

  it("uses 'message' when no event name is sent", () => {
    expect(parseAll(["data: hello\n\n"])).toEqual([{ event: "message", data: "hello" }]);
  });

  it("joins several data lines with newlines", () => {
    expect(parseAll(["event: x\ndata: one\ndata: two\n\n"])).toEqual([
      { event: "x", data: "one\ntwo" },
    ]);
  });

  it("returns several events from one chunk, in order", () => {
    const messages = parseAll(["event: a\ndata: 1\n\nevent: b\ndata: 2\n\n"]);
    expect(messages.map((m) => m.event)).toEqual(["a", "b"]);
  });

  it("handles an event split across chunks at any position", () => {
    const text = 'event: token\ndata: {"text":"split"}\n\n';
    for (let cut = 1; cut < text.length; cut++) {
      expect(parseAll([text.slice(0, cut), text.slice(cut)])).toEqual([
        { event: "token", data: '{"text":"split"}' },
      ]);
    }
  });

  it("handles one character at a time", () => {
    const text = "event: a\ndata: x\n\nevent: b\ndata: y\n\n";
    expect(parseAll([...text])).toHaveLength(2);
  });

  it("accepts CRLF and lone CR line endings", () => {
    expect(parseAll(["event: a\r\ndata: 1\r\n\r\n"])).toEqual([{ event: "a", data: "1" }]);
    // A trailing lone CR is held back in case an LF follows, so end the input with another line.
    expect(parseAll(["event: a\rdata: 1\r\r", ": end\n"])).toEqual([{ event: "a", data: "1" }]);
  });

  it("does not split a CRLF pair that arrives in two chunks", () => {
    expect(parseAll(["event: a\r", "\ndata: 1\r", "\n\r", "\n"])).toEqual([
      { event: "a", data: "1" },
    ]);
  });

  it("ignores comments, id and retry", () => {
    expect(parseAll([": keep-alive\nid: 7\nretry: 1000\nevent: a\ndata: 1\n\n"])).toEqual([
      { event: "a", data: "1" },
    ]);
  });

  it("removes only one leading space from a value", () => {
    expect(parseAll(["data:  two spaces\n\n", "data:none\n\n"]).map((m) => m.data)).toEqual([
      " two spaces",
      "none",
    ]);
  });

  it("skips a byte order mark at the start", () => {
    expect(parseAll(["﻿event: a\ndata: 1\n\n"])).toEqual([{ event: "a", data: "1" }]);
  });

  it("keeps multi-byte text intact", () => {
    expect(parseAll(['event: token\ndata: {"text":"café 日本語 🙂"}\n\n'])[0]?.data).toBe(
      '{"text":"café 日本語 🙂"}',
    );
  });

  it("drops an event that never got its blank line", () => {
    expect(parseAll(["event: token\ndata: cut off"])).toEqual([]);
  });

  it("does not emit an event that has no data", () => {
    expect(parseAll(["event: ping\n\n"])).toEqual([]);
  });
});
