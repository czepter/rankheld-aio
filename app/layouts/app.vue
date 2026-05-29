<template>
  <div
    class="min-h-screen grid"
    style="
      grid-template-columns: 240px 1fr;
      grid-template-rows: 56px 1fr;
      grid-template-areas: &quot;topbar topbar&quot; &quot;sidebar main&quot;;
    "
  >
    <AppTopbar style="grid-area: topbar" />
    <AppSidebar style="grid-area: sidebar" />
    <main
      style="grid-area: main"
      class="overflow-y-auto min-h-[calc(100vh-56px)]"
    >
      <slot />
    </main>
  </div>
</template>
