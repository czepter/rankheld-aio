import { defineNitroConfig } from "nitropack";

export default defineNitroConfig({
  // Import and start workers on server startup
  hooks: {
    ready: async () => {
      // Only start workers in dev or production, not during build
      if (process.env.NODE_ENV !== "build") {
        try {
          const { startWorkers } = await import("./server/workers/index");
          await startWorkers();
        } catch (error) {
          console.error("[Nitro] Failed to start workers:", error);
          // Don't crash the server if workers fail to start
        }
      }
    },
  },
});
