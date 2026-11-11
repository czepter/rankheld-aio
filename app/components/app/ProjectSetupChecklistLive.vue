<script setup lang="ts">
import type { EventType } from "~~/shared/types/events";

/**
 * Renders nothing visible: keeps the setup checklist current while the first import and
 * page discovery are still running, by watching the project event stream.
 *
 * The parent mounts this only while there is something automatic left to
 * wait for. `useProjectEvents` opens its stream on mount and closes it on
 * unmount and has no stop API, so mounting is what opens the connection and
 * an established project never holds one.
 */
const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ refresh: [] }>();

const REFRESH_ON: readonly EventType[] = [
  "gsc-backfill-complete",
  "gsc-incremental-complete",
  "page-discovery",
  "error",
];

const { events, isConnected } = useProjectEvents(props.projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const scheduleRefresh = () => {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => emit("refresh"), 1000);
};

watch(
  () => events.value.at(-1),
  (latest) => {
    if (latest && REFRESH_ON.includes(latest.type)) scheduleRefresh();
  },
);

// The server closes an idle stream after five minutes and the client
// reconnects on its own; events sent in between are gone. Every connection
// after the first one therefore reloads the state once.
let connectedBefore = false;
watch(isConnected, (connected) => {
  if (!connected) return;
  if (connectedBefore) scheduleRefresh();
  connectedBefore = true;
});

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <span hidden aria-hidden="true" />
</template>
