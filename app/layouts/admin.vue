<template>
  <div class="min-h-dvh bg-background text-foreground">
    <AdminTopbar />
    <div class="flex min-h-[calc(100dvh-3.5rem)]">
      <AdminSidebar class="hidden md:block" />
      <main class="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        <div class="mx-auto w-full max-w-[1440px]">
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>
