<template>
  <div class="min-h-screen flex flex-col">
    <LayoutHeader />
    <div class="pt-16.25 flex-1 flex">
      <AdminSidebar class="hidden md:flex" />
      <main class="flex-1 min-w-0 p-6 md:p-8">
        <slot />
      </main>
    </div>
  </div>
</template>
