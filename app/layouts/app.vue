<template>
  <!-- The sidebar owns the full height; the header sits beside it in the
       inset, the way shadcn's SidebarProvider lays it out. -->
  <div
    class="grid h-screen overflow-hidden"
    style="
      grid-template-columns: 256px minmax(0, 1fr);
      grid-template-rows: 56px minmax(0, 1fr);
      grid-template-areas: &quot;sidebar topbar&quot; &quot;sidebar main&quot;;
    "
  >
    <AppSidebar style="grid-area: sidebar" />
    <AppTopbar style="grid-area: topbar" />
    <main
      style="grid-area: main"
      class="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto bg-background"
    >
      <slot />
    </main>
  </div>
</template>
