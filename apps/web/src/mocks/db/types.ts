import type { components } from "@knowledge-bank/api-types";
import type { SampleKey } from "../sample-docs/content";

type Schemas = components["schemas"];

export type ShelfRow = Omit<Schemas["Shelf"], "document_count">;

/** A document as the mock stores it: the API fields plus what the mock needs to behave. */
export type DocumentRow = Schemas["Document"] & {
  /** Which prepared PDF the viewer shows. Null: the uploaded PDF itself is shown. */
  sample: SampleKey | null;
  /** When processing finishes (epoch ms). Null when not processing. */
  ready_at: number | null;
  /** Processing will end in failure (the file name contained "fail" or "corrupt"). */
  will_fail: boolean;
  /** Page count to publish once processing finishes. */
  final_page_count: number | null;
};

export type ProfileRow = Pick<Schemas["Profile"], "id" | "email" | "display_name" | "created_at">;

export const DB_VERSION = 1;

/** Everything the mock API remembers. Plain JSON, so it can be stored in IndexedDB. */
export interface MockDb {
  version: typeof DB_VERSION;
  profile: ProfileRow;
  shelves: ShelfRow[];
  documents: DocumentRow[];
  highlights: Schemas["Highlight"][];
  bookmarks: Schemas["Bookmark"][];
  notes: Schemas["Note"][];
  readingStates: Record<string, Schemas["ReadingState"]>;
  chats: Schemas["Chat"][];
  messages: Schemas["Message"][];
  /** When each question was asked (ISO), for the daily limit. */
  questionTimes: string[];
}
