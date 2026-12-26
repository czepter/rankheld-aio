<script setup lang="ts">
/* The brand's name and spellings; from the next run on, never backwards. */
import { ref, watch } from "vue";

import { aiVisibilityApi } from "~/composables/useAiVisibility";
import {
  brandDomain,
  formatLongDay,
  splitVariants,
} from "~/utils/ai-visibility";
import type { AiVisibilitySettingsViewDto } from "~~/shared/types/ai-visibility";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  view: AiVisibilitySettingsViewDto;
  domain: string | null;
  nextRun: string;
}>();
const emit = defineEmits<{ saved: [view: AiVisibilitySettingsViewDto] }>();

const { t, locale } = useI18n();
const name = ref("");
const variants = ref("");
const tried = ref(false);
const saving = ref(false);
const failed = ref(false);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    name.value = props.view.settings.brandName;
    variants.value = props.view.settings.brandVariants.join(", ");
    tried.value = false;
    failed.value = false;
  },
  { immediate: true },
);

async function save() {
  tried.value = true;
  if (!name.value.trim() || saving.value) return;
  saving.value = true;
  failed.value = false;
  const { settings } = props.view;
  try {
    /* Already switched on, so nothing new is bought: no consent. */
    const view = await $fetch<AiVisibilitySettingsViewDto>(
      `${aiVisibilityApi(props.projectId)}/settings`,
      {
        method: "PUT",
        body: {
          enabled: settings.enabled,
          locationCode: settings.locationCode,
          languageCode: settings.languageCode,
          brandName: name.value.trim(),
          brandVariants: splitVariants(variants.value),
        },
      },
    );
    open.value = false;
    emit("saved", view);
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90vh] max-w-lg overflow-y-auto">
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          t("aiVisibility.brand.title")
        }}</DialogTitle>
        <DialogDescription>{{
          t("aiVisibility.brand.hint", {
            date: formatLongDay(nextRun, locale),
          })
        }}</DialogDescription>
      </DialogHeader>
      <form novalidate class="space-y-4" @submit.prevent="save">
        <div>
          <label
            for="aiv-brand-name"
            class="mb-1.5 block text-sm font-medium text-fg"
          >
            {{ t("aiVisibility.setup.brand") }}
          </label>
          <input
            id="aiv-brand-name"
            v-model="name"
            class="block h-10 w-full rounded-md border border-line bg-field px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50 aria-invalid:border-red max-sm:h-11 max-sm:text-base"
            :aria-invalid="tried && !name.trim() ? 'true' : undefined"
            :aria-describedby="
              tried && !name.trim() ? 'aiv-brand-name-error' : undefined
            "
          />
          <p
            v-if="tried && !name.trim()"
            id="aiv-brand-name-error"
            class="mt-1.5 text-[13.5px] text-red"
          >
            {{ t("aiVisibility.setup.errors.brand") }}
          </p>
        </div>
        <div>
          <label
            for="aiv-brand-variants"
            class="mb-1.5 block text-sm font-medium text-fg"
          >
            {{ t("aiVisibility.setup.variants") }}
          </label>
          <input
            id="aiv-brand-variants"
            v-model="variants"
            class="block h-10 w-full rounded-md border border-line bg-field px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50 max-sm:h-11 max-sm:text-base"
            aria-describedby="aiv-brand-variants-hint"
          />
          <p
            id="aiv-brand-variants-hint"
            class="mt-1.5 text-[13.5px] text-fg-2"
          >
            {{
              brandDomain(domain)
                ? t("aiVisibility.setup.variantsHint", {
                    domain: brandDomain(domain),
                  })
                : t("aiVisibility.setup.variantsHintNoDomain")
            }}
          </p>
        </div>
        <p v-if="failed" role="alert" class="text-sm text-red">
          {{ t("aiVisibility.actions.failed") }}
        </p>
        <div class="flex justify-end gap-2 max-sm:flex-col-reverse">
          <RhButton variant="secondary" @click="open = false">
            {{ t("aiVisibility.actions.cancel") }}
          </RhButton>
          <RhButton :disabled="saving" @click="save">
            {{ t("aiVisibility.actions.save") }}
          </RhButton>
        </div>
      </form>
    </DialogContent>
  </Dialog>
</template>
