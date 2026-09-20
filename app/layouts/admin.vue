<template>
  <!-- Same shape as the product shell: the sidebar owns the full height. -->
  <div class="flex h-dvh overflow-hidden bg-background text-foreground">
    <AdminSidebar class="hidden shrink-0 md:flex" />
    <div class="flex min-w-0 flex-1 flex-col">
      <AdminTopbar />
      <main class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div class="mx-auto w-full max-w-[1440px]">
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>
