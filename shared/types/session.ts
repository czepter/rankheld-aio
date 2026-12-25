/**
 * The signed-in person as the app reads it: the part of Better Auth's session
 * the middleware and the team list look at. Both ways of asking for it, in
 * process on the server and over HTTP in the browser, answer in this shape.
 */
export type SessionData = {
  session: { id: string; userId: string };
  user: {
    id: string;
    email: string;
    emailVerified: boolean;
    role?: string | null;
  };
};

/**
 * Reads the session of the request being rendered inside the server process.
 * Resolves to null for somebody who is not signed in, rejects when the lookup
 * itself fails.
 */
export type SessionLoader = () => Promise<SessionData | null>;

declare module "h3" {
  interface H3EventContext {
    /** Set by server/plugins/03-ssr-session.ts for every request. */
    loadSession?: SessionLoader;
  }
}
