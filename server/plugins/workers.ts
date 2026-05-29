export default defineNitroPlugin((_nitroApp) => {
  if (process.env.NODE_ENV !== "build") {
    // Defer worker startup to allow Nuxt to fully initialize
    setImmediate(async () => {
      try {
        const { startWorkers } = await import("../workers/index");
        await startWorkers();
      } catch (error) {
        console.error("[Workers Plugin] Failed to start workers:", error);
        // Don't crash the server if workers fail to start
      }
    });
  }
});
