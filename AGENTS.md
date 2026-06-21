@/Users/christian/.codex/RTK.md

# Workspace Rules

- Do not start temporary dev servers, Docker containers, or other app/runtime instances.
- Exception: Codex may start and stop the Superpowers Visual Companion server when the user asks to use the visual companion.
- The user starts dev servers and Docker containers.
- Verify only against services that are already running, or ask the user explicitly before starting anything.
