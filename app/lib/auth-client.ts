// Better Auth Vue client. Lives outside the composable so it can also be
// imported from middleware (where Nuxt's auto-import order is less reliable).
//
// We pass an absolute baseURL when running server-side so fetch() can resolve;
// in the browser the client uses same-origin relative paths.

import { createAuthClient } from "better-auth/vue";

const baseURL = import.meta.server
  ? process.env.BETTER_AUTH_URL || "http://localhost:3000"
  : undefined;

export const authClient = createAuthClient(
  baseURL ? { baseURL } : undefined,
);

export type AuthClient = typeof authClient;
