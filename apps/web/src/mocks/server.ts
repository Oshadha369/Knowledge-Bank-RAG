import { setupServer } from "msw/node";
import { handlers } from "./handlers";

/** For tests: the same handlers, running in Node. */
export const server = setupServer(...handlers);
