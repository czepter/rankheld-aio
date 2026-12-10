<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const localePath = useLocalePath();

await navigateTo(localePath("/account/mcp"), { replace: true });
</script>
