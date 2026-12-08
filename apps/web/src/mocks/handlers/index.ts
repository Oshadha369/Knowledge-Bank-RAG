import { accountHandlers } from "./account";
import { annotationHandlers } from "./annotations";
import { chatHandlers } from "./chats";
import { documentHandlers } from "./documents";
import { shelfHandlers } from "./shelves";

export const handlers = [
  ...accountHandlers,
  ...shelfHandlers,
  ...documentHandlers,
  ...annotationHandlers,
  ...chatHandlers,
];
