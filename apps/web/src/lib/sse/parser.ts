export interface SseMessage {
  /** The `event:` name; "message" when the server sent none. */
  event: string;
  /** The `data:` lines joined with newlines. */
  data: string;
}

const LINE_BREAK = /\r\n|\n|\r/;

/**
 * Incremental parser for a Server-Sent Events stream (WHATWG spec). Feed it text as it arrives;
 * the chunks may split lines, events or even a CRLF pair anywhere. Comments and the `id` and
 * `retry` fields are ignored. An event the connection cut short is dropped, as the spec says.
 */
export class SseParser {
  private buffer = "";
  private eventName = "";
  private dataLines: string[] = [];
  private atStart = true;

  feed(chunk: string): SseMessage[] {
    this.buffer += chunk;
    if (this.atStart && this.buffer.length > 0) {
      this.atStart = false;
      if (this.buffer.startsWith("﻿")) this.buffer = this.buffer.slice(1);
    }

    const messages: SseMessage[] = [];
    for (;;) {
      const match = LINE_BREAK.exec(this.buffer);
      if (!match) break;
      // A lone CR at the very end may be the first half of a CRLF; wait for the next chunk.
      if (match[0] === "\r" && match.index === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const message = this.processLine(line);
      if (message) messages.push(message);
    }
    return messages;
  }

  private processLine(line: string): SseMessage | null {
    if (line === "") {
      if (this.dataLines.length === 0) {
        this.eventName = "";
        return null;
      }
      const message = { event: this.eventName || "message", data: this.dataLines.join("\n") };
      this.eventName = "";
      this.dataLines = [];
      return message;
    }
    if (line.startsWith(":")) return null;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") this.eventName = value;
    else if (field === "data") this.dataLines.push(value);
    return null;
  }
}
