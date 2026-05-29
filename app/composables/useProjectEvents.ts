import { ref, onMounted, onUnmounted, type Ref } from "vue";

interface ProjectEvent {
  event_type: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

interface UseProjectEventsReturn {
  events: Ref<ProjectEvent[]>;
  isConnected: Ref<boolean>;
  error: Ref<string | null>;
  reconnecting: Ref<boolean>;
}

export function useProjectEvents(projectCuid: string): UseProjectEventsReturn {
  const events: Ref<ProjectEvent[]> = ref([]);
  const isConnected: Ref<boolean> = ref(false);
  const error: Ref<string | null> = ref(null);
  const reconnecting: Ref<boolean> = ref(false);

  let eventSource: EventSource | null = null;
  let reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = 5000; // Start with 5 seconds
  const maxReconnectDelayMs = 30000; // Cap at 30 seconds
  const reconnectBackoffMultiplier = 2;
  const maxEventCount = 100;

  const closeConnection = () => {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    isConnected.value = false;
  };

  const clearReconnectTimeout = () => {
    if (reconnectTimeoutId) {
      clearTimeout(reconnectTimeoutId);
      reconnectTimeoutId = null;
    }
  };

  const connect = () => {
    closeConnection();
    clearReconnectTimeout();

    try {
      const eventSourceUrl = `/api/projects/${projectCuid}/events`;
      eventSource = new EventSource(eventSourceUrl);

      eventSource.onopen = () => {
        isConnected.value = true;
        error.value = null;
        reconnecting.value = false;
        reconnectDelayMs = 5000; // Reset backoff on successful connection
      };

      eventSource.onmessage = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data) as ProjectEvent;
          events.value.push(data);

          // Keep only the last 100 events
          if (events.value.length > maxEventCount) {
            events.value.splice(0, events.value.length - maxEventCount);
          }
        } catch (parseError) {
          error.value = `Failed to parse event: ${parseError instanceof Error ? parseError.message : String(parseError)}`;
          console.error("Event parse error:", parseError);
        }
      };

      eventSource.onerror = () => {
        isConnected.value = false;
        reconnecting.value = true;

        if (eventSource && eventSource.readyState === EventSource.CLOSED) {
          error.value = "Connection closed";
          scheduleReconnect();
        } else if (
          eventSource &&
          eventSource.readyState === EventSource.CONNECTING
        ) {
          error.value = "Connection failed";
        }
      };
    } catch (connectError) {
      error.value = `Failed to create EventSource: ${connectError instanceof Error ? connectError.message : String(connectError)}`;
      console.error("EventSource creation error:", connectError);
      scheduleReconnect();
    }
  };

  const scheduleReconnect = () => {
    clearReconnectTimeout();
    reconnecting.value = true;

    reconnectTimeoutId = setTimeout(() => {
      connect();
    }, reconnectDelayMs);

    // Exponential backoff: 5s, 10s, 20s, 30s, 30s, ...
    reconnectDelayMs = Math.min(
      reconnectDelayMs * reconnectBackoffMultiplier,
      maxReconnectDelayMs,
    );
  };

  onMounted(() => {
    connect();
  });

  onUnmounted(() => {
    closeConnection();
    clearReconnectTimeout();
  });

  return {
    events,
    isConnected,
    error,
    reconnecting,
  };
}
