type VisualQueryValue = string | null | Array<string | null> | undefined;

type VisualQuery = Record<string, VisualQueryValue>;

const visualPrototypeQueryKey = "visual-prototype";

function flagEnabled(value: unknown) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function queryEnabled(value: VisualQueryValue) {
  if (Array.isArray(value)) return value.includes("1");
  return value === "1";
}

export function isVisualPrototypeMode(query: VisualQuery) {
  const config = useRuntimeConfig();
  const serverEnvEnabled =
    import.meta.server &&
    flagEnabled(process.env.NUXT_PUBLIC_VISUAL_PROTOTYPE_BYPASS);

  return (
    import.meta.dev &&
    (flagEnabled(config.public.visualPrototypeBypass) || serverEnvEnabled) &&
    queryEnabled(query[visualPrototypeQueryKey])
  );
}
