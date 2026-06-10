<script setup lang="ts">
definePageMeta({
  // Public on purpose: under the hard verification gate a sign-in attempt
  // creates no session, so the "auth" middleware would bounce this page back
  // to /login in a loop. The email arrives via the query string instead.
  title: "auth.verifyEmailPending.title",
  description: "auth.verifyEmailPending.description",
  layout: "auth",
});

const { user, signOut, session } = useAuth();
const router = useRouter();
const route = useRoute();
const localePath = useLocalePath();

// Email comes from the live session (soft-gate arrival) or, when no session
// exists, the query string set by /login (hard-gate arrival).
const email = computed(
  () =>
    user.value?.email ??
    (typeof route.query.email === "string" ? route.query.email : ""),
);

const state = ref<"idle" | "sending" | "sent" | "throttled" | "error">("idle");
const errorMsg = ref("");

// Throttle resends: a short-lived cookie marks a recent send so a refresh or
// re-navigation through the auth gate doesn't re-trigger SMTP. Manual "Resend"
// deliberately bypasses it.
const sentCookie = useCookie<string | null>("vep_sent", {
  maxAge: 60 * 10,
  sameSite: "lax",
});

async function send() {
  if (!email.value) {
    state.value = "error";
    errorMsg.value = "Missing email";
    return;
  }

  state.value = "sending";
  // Routes through our own endpoint (not client.sendVerificationEmail) because
  // Better Auth swallows the send hook's errors — this one awaits SMTP and
  // reports the real outcome.
  try {
    await $fetch("/api/resend-verification", {
      method: "POST",
      body: { email: email.value, callbackURL: localePath("/dashboard") },
    });
  } catch (error) {
    state.value = "error";
    errorMsg.value =
      (error as { data?: { message?: string } }).data?.message ??
      (error instanceof Error ? error.message : "Send failed");
    return;
  }

  sentCookie.value = "1";
  state.value = "sent";
}

onMounted(async () => {
  // Soft-gate arrivals carry no ?email query and lean on the live session for
  // the address. `useSession()` hydrates asynchronously, so without this wait
  // onMounted runs while `user` is still null and send() would fail with a
  // spurious "Missing email". Block until the session settles (or an email is
  // already known from the query string).
  if (!email.value && session.value.isPending) {
    await until(() => session.value.isPending).toBe(false);
  }

  // Verified users have no business here — send them home.
  if (user.value?.emailVerified) {
    void router.replace(localePath("/dashboard"));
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
            stroke="#151515"
            stroke-width="1.5"
            fill="none"
          />
          <line
            x1="9.5"
            y1="9.5"
            x2="13"
            y2="13"
            stroke="#151515"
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
        <p v-else-if="state === 'throttled'" class="text-muted-foreground">
          {{ $t("auth.verifyEmailPending.throttled") }}
        </p>
        <p v-else-if="state === 'error'" class="text-destructive">
          {{ $t("auth.verifyEmailPending.failure") }}: {{ errorMsg }}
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
        @click="onSignOut"
      >
        {{ $t("auth.verifyEmailPending.signOut") }}
      </button>
    </div>
  </div>
</template>
