<template>
  <!-- Header and sidebar sit on the shell grey and stay put; the content is a
       rounded panel that scrolls on its own. -->
  <div
    class="grid h-screen overflow-hidden bg-shell"
    style="
      grid-template-columns: 244px minmax(0, 1fr);
      grid-template-rows: 58px minmax(0, 1fr);
      grid-template-areas: &quot;topbar topbar&quot; &quot;sidebar main&quot;;
    "
  >
    <AppTopbar style="grid-area: topbar" />
    <AppSidebar style="grid-area: sidebar" />
    <main
      style="grid-area: main"
      class="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto rounded-tl-xl bg-surface"
    >
      <slot />
    </main>
  </div>
</template>
