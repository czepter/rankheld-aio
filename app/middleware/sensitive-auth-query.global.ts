export default defineNuxtRouteMiddleware((to) => {
  const sanitizedQuery = stripSensitiveAuthQuery(to.query);
  if (!sanitizedQuery) return;

  return navigateTo(
    {
      path: to.path,
      query: sanitizedQuery,
      hash: to.hash,
    },
    { replace: true },
  );
});
