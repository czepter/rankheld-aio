// Thin wrapper over Better Auth's Vue client.
//
// Exposes reactive session/user/isAuthenticated/isAdmin computeds for use in
// components, plus the auth-client itself so pages can call any method
// (signUp, signIn, signOut, resetPassword, verifyEmail, changeEmail, etc.)
// directly without re-wrapping each one here.

import { authClient } from "~/lib/auth-client";

export function useAuth() {
  const session = authClient.useSession();

  const signOut: typeof authClient.signOut = async (...args) => {
    const result = await authClient.signOut(...args);
    if (typeof clearNuxtData === "function") {
      clearNuxtData();
    }
    return result;
  };

  return {
    session,
    client: authClient,
    user: computed(() => session.value.data?.user ?? null),
    isAuthenticated: computed(() => !!session.value.data?.user),
    isAdmin: computed(
      () =>
        (session.value.data?.user as { role?: string } | undefined)?.role ===
        "admin",
    ),
    isPending: computed(() => session.value.isPending),
    signUp: authClient.signUp,
    signIn: authClient.signIn,
    signOut,
  };
}
