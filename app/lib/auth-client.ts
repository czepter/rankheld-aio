// Better Auth Vue client. Lives outside the composable so it can also be
// imported from middleware (where Nuxt's auto-import order is less reliable).
//
// We pass an absolute baseURL when running server-side so fetch() can resolve;
// in the browser the client uses same-origin relative paths.

import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/vue";

const baseURL = import.meta.server
  ? process.env.BETTER_AUTH_URL || "http://localhost:9999"
  : undefined;

// Mirror the server's user.additionalFields so the client's typed endpoints
// (signUp, updateUser) accept them. Kept as a manual spec to avoid pulling
// server code into the client bundle.
const plugins = [
  inferAdditionalFields({
    user: {
      locale: { type: "string", required: false, input: true },
    },
  }),
];

export const authClient = createAuthClient(
  baseURL ? { baseURL, plugins } : { plugins },
);

export type AuthClient = typeof authClient;
