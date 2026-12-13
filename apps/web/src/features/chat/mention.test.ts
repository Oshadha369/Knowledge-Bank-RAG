import { describe, expect, it } from "vitest";
import { findMention } from "./mention";

describe("findMention", () => {
  it("finds the name being typed at the cursor", () => {
    expect(findMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(findMention("Explain @cell bio", 17)).toEqual({ start: 8, query: "cell bio" });
    expect(findMention("Explain @cell and more", 13)).toEqual({ start: 8, query: "cell" });
  });

  it("leaves email addresses, finished lines and plain text alone", () => {
    expect(findMention("write to a@example.com", 22)).toBeNull();
    expect(findMention("@cell\nand", 9)).toBeNull();
    expect(findMention("no mention", 10)).toBeNull();
    expect(findMention("meet @ noon", 11)).toBeNull();
  });
});
