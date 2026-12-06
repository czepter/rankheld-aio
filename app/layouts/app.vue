<template>
  <!-- Header and sidebar sit on the shell grey and stay put; the content is a
       rounded panel that scrolls on its own. The shell clips instead of
       hiding, so focus or scrollIntoView cannot shift it, and overscroll stays
       inside each scroller. Below `md` the sidebar column is
       gone and the header opens the navigation as a drawer. CSS alone decides,
       so the server markup is right before hydration. -->
  <div
    class="grid h-dvh overflow-clip overscroll-none bg-shell grid-cols-[minmax(0,1fr)] grid-rows-[58px_minmax(0,1fr)] md:grid-cols-[244px_minmax(0,1fr)]"
  >
    <AppTopbar class="col-span-full" />
    <AppSidebar class="max-md:hidden" />
    <main
      class="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain bg-surface md:rounded-tl-xl"
    >
      <slot />
    </main>
  </div>
</template>
