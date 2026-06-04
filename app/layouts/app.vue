<template>
  <div
    class="grid min-h-screen overflow-x-hidden"
    style="
      grid-template-columns: 240px minmax(0, 1fr);
      grid-template-rows: 56px minmax(0, 1fr);
      grid-template-areas: &quot;topbar topbar&quot; &quot;sidebar main&quot;;
    "
  >
    <AppTopbar style="grid-area: topbar" />
    <AppSidebar style="grid-area: sidebar" />
    <main
      style="grid-area: main"
      class="min-h-[calc(100vh-56px)] min-w-0 overflow-x-hidden overflow-y-auto bg-background"
    >
      <slot />
    </main>
  </div>
</template>
