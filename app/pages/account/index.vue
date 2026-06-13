<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const localePath = useLocalePath();

await navigateTo(localePath("/account/profile"), { replace: true });
</script>
