<script setup lang="ts">
definePageMeta({
  title: "auth.onboarding.title",
  description: "auth.onboarding.subheading",
  middleware: "auth",
  layout: "auth",
});

const { $toast } = useNuxtApp();
const { t } = useI18n();

const step = ref(1);
const projectUrl = ref("");
const projectName = ref("");
const projectCuid = ref("");
const loading = ref(false);

const steps = computed(() => [
  { n: 1, label: t("auth.onboarding.step1") },
  { n: 2, label: t("auth.onboarding.step2") },
  { n: 3, label: t("auth.onboarding.step3") },
]);

const createProject = async () => {
  if (!projectUrl.value.trim()) return;

  loading.value = true;
  try {
    const result = await $fetch<{ project: { id: string } }>("/api/projects", {
      method: "POST",
      body: {
        rootUrl: projectUrl.value,
        name: projectName.value.trim() || undefined,
      },
    });
    projectCuid.value = result.project.id;
    step.value = 2;
  } catch (error) {
    $toast.error(t("auth.onboarding.createFailed"), {
      description:
        error instanceof Error ? error.message : t("auth.errors.generic"),
    });
  } finally {
    loading.value = false;
  }
};

const connectGsc = () => {
  if (!projectCuid.value) return;
  loading.value = true;
  // Full-page redirect into the Google OAuth flow. The callback creates the
  // GSC connection and returns the user to gsc-select?onboarding=1, where the
  // best-fit property is preselected.
  window.location.href = `/api/gsc/oauth-start?projectCuid=${encodeURIComponent(
    projectCuid.value,
  )}&onboarding=1`;
};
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
      <span class="text-sm font-bold tracking-tight text-foreground">
        Search Console
      </span>
    </div>

    <!-- Card -->
    <div class="bg-card border border-border rounded-md p-8">
      <!-- Stepper -->
      <ol class="mb-6 flex items-center gap-2 text-xs">
        <li
          v-for="(item, index) in steps"
          :key="item.n"
          class="flex items-center gap-2"
        >
          <span
            class="flex size-5 items-center justify-center rounded-full border text-[11px] font-medium"
            :class="
              step >= item.n
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground'
            "
          >
            {{ item.n }}
          </span>
          <span
            :class="
              step >= item.n ? 'text-foreground' : 'text-muted-foreground'
            "
          >
            {{ item.label }}
          </span>
          <span
            v-if="index < steps.length - 1"
            class="mx-1 h-px w-3 bg-border"
            aria-hidden="true"
          />
        </li>
      </ol>

      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">
        {{ $t("auth.onboarding.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.onboarding.subheading") }}
      </p>

      <!-- Step 1: project URL -->
      <form
        v-if="step === 1"
        class="flex flex-col gap-4"
        @submit.prevent="createProject"
      >
        <Field>
          <FieldLabel for="onboarding-url">
            {{ $t("auth.onboarding.urlLabel") }}
          </FieldLabel>
          <Input
            id="onboarding-url"
            v-model="projectUrl"
            type="text"
            inputmode="url"
            autocomplete="url"
            :placeholder="$t('auth.onboarding.urlPlaceholder')"
            required
          />
        </Field>
        <Field>
          <FieldLabel for="onboarding-name">
            {{ $t("auth.onboarding.nameLabel") }}
          </FieldLabel>
          <Input
            id="onboarding-name"
            v-model="projectName"
            type="text"
            :placeholder="$t('auth.onboarding.namePlaceholder')"
          />
        </Field>

        <Button type="submit" class="w-full mt-1" :loading>
          {{ $t("auth.onboarding.continue") }}
        </Button>
      </form>

      <!-- Step 2: connect GSC -->
      <div v-else class="flex flex-col gap-4">
        <p class="text-sm text-muted-foreground leading-relaxed">
          {{ $t("auth.onboarding.connectExplainer") }}
        </p>
        <Button class="w-full" :loading @click="connectGsc">
          <Icon name="lucide:link" class="mr-1.5 size-4" aria-hidden="true" />
          {{ $t("auth.onboarding.connectCta") }}
        </Button>
      </div>
    </div>
  </div>
</template>
