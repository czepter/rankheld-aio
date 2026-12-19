<script setup lang="ts">
/* The rights a connected client holds, edited after the fact. A change counts
   from the client's next request. */
const props = defineProps<{
  consentId: number;
  clientName: string;
  scope: string;
  editableScopes: string[];
}>();
const emit = defineEmits<{ saved: [] }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();

const open = ref(false);
const selected = ref<string[]>([]);
const saving = ref(false);
const failed = ref(false);

const granted = computed(() => props.scope.split(/\s+/).filter(Boolean));
const canSave = computed(() => {
  if (saving.value || selected.value.length === 0) return false;
  const current = granted.value.filter((scope) =>
    props.editableScopes.includes(scope),
  );
  return (
    current.length !== selected.value.length ||
    selected.value.some((scope) => !current.includes(scope))
  );
});

watch(open, (isOpen) => {
  if (!isOpen) return;
  selected.value = props.editableScopes.filter((scope) =>
    granted.value.includes(scope),
  );
  failed.value = false;
});

function setOpen(next: boolean) {
  if (!next && saving.value) return;
  open.value = next;
}

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  failed.value = false;
  try {
    await $fetch(`/api/account/mcp/consents/${props.consentId}`, {
      method: "PATCH",
      body: { scopes: selected.value },
    });
    open.value = false;
    emit("saved");
    $toast.success(t("account.mcp.scopesSaved"));
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}

const scopeLabel = (scope: string) => scope.replace(/^rankheld:/, "");
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogTrigger as-child>
      <Button variant="outline">
        {{ $t("account.mcp.editScopes") }}
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>
          {{ $t("account.mcp.scopesTitle", { name: clientName }) }}
        </DialogTitle>
      </DialogHeader>

      <form class="grid gap-4" @submit.prevent="save">
        <fieldset class="min-w-0">
          <legend class="sr-only">{{ $t("account.mcp.scopes") }}</legend>
          <label
            v-for="item in editableScopes"
            :key="item"
            class="flex min-h-9 items-center gap-2 border-b border-border text-sm last:border-b-0"
          >
            <input
              v-model="selected"
              type="checkbox"
              class="size-4 shrink-0"
              :value="item"
            />
            <span class="min-w-0 font-mono text-xs break-all">
              {{ scopeLabel(item) }}
            </span>
          </label>
        </fieldset>

        <p v-if="failed" class="text-sm text-destructive" role="alert">
          {{ $t("account.mcp.scopesSaveFailed") }}
        </p>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            :disabled="saving"
            @click="setOpen(false)"
          >
            {{ $t("detail.common.cancel") }}
          </Button>
          <Button type="submit" :disabled="!canSave" :loading="saving">
            {{ $t("account.mcp.saveScopes") }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
