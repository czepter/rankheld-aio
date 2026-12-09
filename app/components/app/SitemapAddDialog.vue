<script setup lang="ts">
/* A sitemap the crawler does not find on its own, added by its address. */
const props = defineProps<{ projectId: string }>();
const open = defineModel<boolean>("open", { required: true });

const { add, busy } = useSitemapActions(props.projectId);

const url = ref("");
const error = ref("");

watch(open, (isOpen) => {
  if (!isOpen) return;
  url.value = "";
  error.value = "";
});

async function save() {
  if (!url.value.trim() || busy.value) return;
  error.value = (await add(url.value.trim())) ?? "";
  if (!error.value) open.value = false;
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle>{{ $t("detail.sitemap.addDialog.title") }}</DialogTitle>
        <DialogDescription>
          {{ $t("detail.sitemap.addDialog.description") }}
        </DialogDescription>
      </DialogHeader>

      <form class="grid gap-4" @submit.prevent="save">
        <label class="grid gap-1.5 text-sm">
          <span class="text-muted-foreground">
            {{ $t("detail.sitemap.addDialog.url") }}
          </span>
          <Input
            v-model="url"
            type="url"
            required
            autocomplete="off"
            :placeholder="$t('detail.sitemap.addDialog.placeholder')"
          />
        </label>
        <p v-if="error" class="text-sm text-destructive" role="alert">
          {{ error }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" @click="open = false">
            {{ $t("detail.common.cancel") }}
          </Button>
          <Button type="submit" :disabled="!url.trim() || busy">
            {{ $t("detail.sitemap.addDialog.submit") }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
