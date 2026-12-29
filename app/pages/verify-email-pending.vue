<script setup lang="ts">
import { detectSecureCookie } from "~/composables/useSecureCookie";
import { authErrorKey } from "~/utils/auth-error";

definePageMeta({
  // Public on purpose: under the hard verification gate a sign-in attempt
  // creates no session, so the "auth" middleware would bounce this page back
  // to /login in a loop. The address comes from the live session, or — under
  // the hard gate where there is none — the `vep_email` cookie /login writes.
  title: "auth.verifyEmailPending.title",
  description: "auth.verifyEmailPending.description",
  layout: "auth",
});

const { user, client, signOut } = useAuth();
const router = useRouter();
const localePath = useLocalePath();

// /login hands the unverified address off here via this cookie: the URL can't
// carry it (the global `sensitive-auth-query` middleware strips `email`) and
// under the hard gate there is no session to read it from. (No `?email` query
// path: that same middleware would strip it before this page mounts.)
const pendingEmailCookie = useCookie<string | null>("vep_email", {
  maxAge: 60 * 10,
  sameSite: "lax",
  secure: detectSecureCookie(),
});
const sessionEmail = ref("");
// Address sources, in priority order: the reactive session, the explicit
// session fetch on mount, then the cookie. Session-derived addresses win so a
// stale `vep_email` cookie can never override the real signed-in user — the
// cookie is only the fallback for the hard-gate case where no session exists.
const email = computed(
  () =>
    user.value?.email || sessionEmail.value || pendingEmailCookie.value || "",
);

const state = ref<
  "idle" | "sending" | "sent" | "notSent" | "throttled" | "error"
>("idle");
const errorKey = ref("auth.errors.generic");

// Throttle resends: a short-lived cookie marks a recent send so a refresh or
// re-navigation through the auth gate doesn't re-trigger SMTP. Manual "Resend"
// deliberately bypasses it.
const sentCookie = useCookie<string | null>("vep_sent", {
  maxAge: 60 * 10,
  sameSite: "lax",
  secure: detectSecureCookie(),
});

async function send() {
  if (!email.value) {
    state.value = "error";
    errorKey.value = "auth.errors.signInAgain";
    return;
  }

  state.value = "sending";
  // Routes through our own endpoint (not client.sendVerificationEmail) because
  // Better Auth swallows the send hook's errors — this one awaits SMTP and
  // reports the real outcome.
  try {
    await $fetch<{ ok: true }>("/api/resend-verification", {
      method: "POST",
      body: { email: email.value, callbackURL: localePath("/dashboard") },
    });
    sentCookie.value = "1";
    state.value = "sent";
  } catch (error) {
    state.value = "error";
    errorKey.value = authErrorKey(
      { status: (error as { statusCode?: number }).statusCode },
      "verifyEmail",
    );
    return;
  }
}

async function goToLogin() {
  await router.push(localePath("/login"));
}

onMounted(async () => {
  // Soft-gate redirects and direct navigation arrive with no ?email query and
  // lean on the session for the address. The reactive `useSession()` may still
  // be unhydrated here, so resolve it explicitly instead of racing it — racing
  // it is what previously left the page stuck on "Missing email".
  if (!email.value) {
    const { data } = await client.getSession();
    sessionEmail.value = data?.user?.email ?? "";
    if (data?.user?.emailVerified) {
      void router.replace(localePath("/dashboard"));
      return;
    }
  }

  // Verified users have no business here — send them home.
  if (user.value?.emailVerified) {
    void router.replace(localePath("/dashboard"));
    return;
  }

  // No address anywhere (logged out, nothing in the query): we can't verify an
  // unknown account, so route to login instead of dead-ending on an error.
  if (!email.value) {
    void router.replace(localePath("/login"));
    return;
  }

  // Auto-send once per throttle window; otherwise show the "already sent" state
  // with a manual resend escape hatch. (We send here rather than trusting a
  // `?sent=1` flag from /login — Better Auth does not send on sign-in unless
  // `sendOnSignIn` is enabled, so that flag claimed success without delivery.)
  if (sentCookie.value) {
    state.value = "throttled";
    return;
  }
  void send();
});

async function onSignOut() {
  await signOut();
  await router.push(localePath("/login"));
}
</script>

<template>
  <div class="w-full max-w-[380px]">
    <!-- Logo -->
    <div class="flex items-center gap-2.5 mb-7">
      <div
        class="w-7 h-7 bg-primary rounded-sm flex items-center justify-center shrink-0"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle
            cx="6.5"
            cy="6.5"
            r="4"
            stroke="var(--on-fg)"
            stroke-width="1.5"
            fill="none"
          />
          <line
            x1="9.5"
            y1="9.5"
            x2="13"
            y2="13"
            stroke="var(--on-fg)"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      </div>
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <!-- Card -->
    <div class="bg-card border border-border rounded-md p-8">
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">
        {{ $t("auth.verifyEmailPending.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.verifyEmailPending.subheading", { email }) }}
      </p>

      <div class="text-sm mb-6">
        <div
          v-if="state === 'sending'"
          class="flex items-center gap-2 text-muted-foreground"
        >
          <Spinner />
          <span>{{ $t("auth.verifyEmailPending.sending") }}</span>
        </div>
        <p v-else-if="state === 'sent'" class="text-success">
          {{ $t("auth.verifyEmailPending.sent") }}
        </p>
        <p v-else-if="state === 'notSent'" class="text-muted-foreground">
          {{ $t("auth.verifyEmailPending.notSent") }}
        </p>
        <p v-else-if="state === 'throttled'" class="text-muted-foreground">
          {{ $t("auth.verifyEmailPending.throttled") }}
        </p>
        <p v-else-if="state === 'error'" class="text-destructive">
          {{ $t("auth.verifyEmailPending.failure") }}: {{ $t(errorKey) }}
        </p>
      </div>

      <Button
        class="w-full"
        :loading="state === 'sending'"
        :disabled="state === 'sending'"
        @click="send"
      >
        {{ $t("auth.verifyEmailPending.resend") }}
      </Button>

      <button
        type="button"
        class="mt-5 w-full text-center text-[13px] text-muted-foreground hover:text-foreground transition-colors"
        @click="state === 'notSent' ? goToLogin() : onSignOut()"
      >
        {{
          $t(
            state === "notSent"
              ? "auth.verifyEmailPending.goLogin"
              : "auth.verifyEmailPending.signOut",
          )
        }}
      </button>
    </div>
  </div>
</template>
