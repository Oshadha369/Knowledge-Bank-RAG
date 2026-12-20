import type { components } from "@knowledge-bank/api-types";
import type { AnswerPlan } from "./answers";
import { controls, sleep } from "./controls";
import { commit, getDb } from "./db/store";
import { now } from "./db/helpers";

type Citation = components["schemas"]["Citation"];

const encoder = new TextEncoder();
const SLOW_FACTOR = 12;
/** How many pieces an answer streams before a scripted failure strikes. */
const FAIL_AFTER_PIECES = 3;

/** Answers that are being written, by assistant message id. `stopped` is set by the stop endpoint. */
export const activeStreams = new Map<string, { stopped: boolean; cancelled: boolean }>();

function sse(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export interface StreamArgs {
  chatId: string;
  messageId: string;
  userMessageId: string;
  plan: AnswerPlan;
  /** Scenario markers found in the question: error, slow, disconnect. */
  scenarios: ReadonlySet<string>;
  tokensIn: number;
}

/**
 * Streams a planned answer as Server-Sent Events: start, token and citation events, then done.
 * Saves the assistant message however it ends.
 */
export function startAnswerStream(args: StreamArgs): Response {
  const { chatId, messageId, userMessageId, plan, scenarios, tokensIn } = args;
  const state = { stopped: false, cancelled: false };
  activeStreams.set(messageId, state);

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (!state.cancelled) controller.enqueue(sse(event, data));
      };
      const close = () => {
        activeStreams.delete(messageId);
        try {
          controller.close();
        } catch {
          // Already closed because the client left.
        }
      };

      void (async () => {
        const pause = controls.tokenDelayMs * (scenarios.has("slow") ? SLOW_FACTOR : 1);
        const citations: Citation[] = [];
        let content = "";
        let pieces = 0;
        let outcome: "finished" | "error" | "dropped" = "finished";

        send("start", { message_id: messageId, user_message_id: userMessageId });

        write: for (const [index, paragraph] of plan.paragraphs.entries()) {
          if (index > 0) {
            content += "\n\n";
            send("token", { text: "\n\n" });
          }
          for (const piece of paragraph.text.match(/\S+\s*/g) ?? []) {
            await sleep(pause);
            if (state.stopped || state.cancelled) break write;
            if (
              pieces === FAIL_AFTER_PIECES &&
              (scenarios.has("error") || scenarios.has("limit"))
            ) {
              outcome = "error";
              break write;
            }
            if (pieces === FAIL_AFTER_PIECES && scenarios.has("disconnect")) {
              outcome = "dropped";
              break write;
            }
            send("token", { text: piece });
            content += piece;
            pieces += 1;
          }
          if (paragraph.citation) {
            const citation = { ...paragraph.citation, document_available: true };
            citations.push(citation);
            send("citation", citation);
          }
        }

        // What was written is kept, whole or not, so that it can be shown and written again.
        const incomplete = outcome !== "finished" || state.stopped || state.cancelled;
        const db = await getDb();
        const chat = db.chats.find((candidate) => candidate.id === chatId);
        if (chat) {
          const timestamp = now();
          db.messages.push({
            id: messageId,
            chat_id: chatId,
            role: "assistant",
            content: content.trimEnd(),
            citations,
            mentioned_document_ids: [],
            incomplete,
            created_at: timestamp,
          });
          chat.updated_at = timestamp;
          await commit();
        }

        if (outcome === "error") {
          send("error", {
            code: scenarios.has("limit") ? "ai_limit_reached" : "provider_unavailable",
            message: scenarios.has("limit")
              ? "The AI allowance for today is used up. It works again after the reset."
              : "Something went wrong while writing the answer. Please try again.",
          });
          return close();
        }
        if (outcome === "dropped") return close(); // No `done`: the client must notice.

        send("done", {
          message_id: messageId,
          tokens_in: tokensIn,
          tokens_out: pieces,
          incomplete,
        });
        close();
      })();
    },
    cancel() {
      state.cancelled = true;
    },
  });

  return new Response(body, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

/** Rough token count, good enough for the usage numbers in `done`. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
