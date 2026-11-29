<script setup lang="ts">
definePageMeta({
  title: "auth.verifyEmail.title",
  description: "auth.verifyEmail.description",
  layout: "auth",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { client } = useAuth();

const state = ref<"idle" | "verifying" | "ok" | "error">("idle");
const errorMsg = ref("");

onMounted(async () => {
  const token = typeof route.query.token === "string" ? route.query.token : "";
  if (!token) {
    state.value = "error";
    errorMsg.value = "Missing token";
    return;
  }

  state.value = "verifying";
  const result = await client.verifyEmail({
    query: { token },
  });

  if (result.error) {
    state.value = "error";
    errorMsg.value = result.error.message ?? "Verification failed";
    return;
  }

  state.value = "ok";
  setTimeout(() => router.push(localePath("/login")), 1500);
});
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
        {{ $t("auth.verifyEmail.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.verifyEmail.subheading") }}
      </p>

      <div class="text-sm mb-6">
        <div
          v-if="state === 'verifying' || state === 'idle'"
          class="flex items-center gap-2 text-muted-foreground"
        >
          <Spinner />
          <span>{{ $t("auth.verifyEmail.verifying") }}</span>
        </div>
        <p v-else-if="state === 'ok'" class="text-success">
          {{ $t("auth.verifyEmail.success") }}
        </p>
        <p v-else class="text-destructive">
          {{ $t("auth.verifyEmail.failure") }}: {{ errorMsg }}
        </p>
      </div>

      <Button as-child variant="outline" class="w-full">
        <NuxtLink :to="localePath('/login')">
          {{ $t("auth.verifyEmail.goLogin") }}
        </NuxtLink>
      </Button>
    </div>
  </div>
</template>
