import { HttpResponse } from "msw";
import { removeAccount } from "../auth/accounts";
import { commit, getDb, getOpenAccount, resetDb } from "../db/store";
import { settleDocuments, toDocument, toProfile, toShelf, now } from "../db/helpers";
import { ApiProblem } from "../http-problem";
import { noContent, readBody, route, text } from "../http";
import { modelStatusReport } from "../model-status";

export const accountHandlers = [
  route.get("/health", () => HttpResponse.json({ status: "ok" as const })),

  route.get("/me", async () => HttpResponse.json(toProfile(await getDb()))),

  route.get("/model-status", () => HttpResponse.json(modelStatusReport())),

  route.patch("/me", async ({ request }) => {
    const body = await readBody(request);
    const displayName = text(body, "display_name", { max: 80 });
    const db = await getDb();
    db.profile.display_name = displayName ?? null;
    await commit();
    return HttpResponse.json(toProfile(db));
  }),

  route.delete("/me", async ({ request }) => {
    const body = await readBody(request);
    if (body.confirmation !== "DELETE") {
      throw new ApiProblem(
        422,
        "confirmation_required",
        "Type DELETE to confirm that you want to delete your account.",
        { field: "confirmation" },
      );
    }
    const open = getOpenAccount();
    if (open) await removeAccount(open.id);
    await resetDb({ empty: true });
    return noContent();
  }),

  route.get("/me/export", async () => {
    const db = await getDb();
    if (settleDocuments(db)) await commit();
    return HttpResponse.json(
      {
        exported_at: now(),
        profile: toProfile(db),
        shelves: db.shelves.map((shelf) => toShelf(db, shelf)),
        documents: db.documents.map(toDocument),
        highlights: db.highlights,
        bookmarks: db.bookmarks,
        notes: db.notes,
        chats: db.chats.map((chat) => ({
          chat,
          messages: db.messages.filter((message) => message.chat_id === chat.id),
        })),
      },
      { headers: { "Content-Disposition": 'attachment; filename="knowledge-bank-export.json"' } },
    );
  }),
];
