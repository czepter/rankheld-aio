/* Test-only: compiles a component so a test can run it without a Nuxt build.
   Vitest has no Vue plugin here, so imports are handed in by the test. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { transform } from "esbuild";
import { compileScript, parse } from "vue/compiler-sfc";
import type * as VueRuntime from "vue";
import type * as VueServerRenderer from "vue/server-renderer";

const require = createRequire(import.meta.url);

/* One CommonJS instance for the component and the renderer. */
export const vue = require("vue") as typeof VueRuntime;
export const { renderToString } =
  require("vue/server-renderer") as typeof VueServerRenderer;

const IMPORT =
  /^import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm;

/** `{ a, type B, c as d }` or a default name, as a destructuring statement. */
function binding(clause: string, source: string) {
  const from = `__modules[${JSON.stringify(source)}]`;
  if (!clause.startsWith("{")) return `const ${clause} = ${from}.default;`;
  const names = clause
    .slice(1, -1)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "))
    .map((name) => name.replace(/\s+as\s+/, ": "));
  return `const { ${names.join(", ")} } = ${from};`;
}

/**
 * `modules` answers the component's import statements by their specifier;
 * `globals` stands in for what Nuxt would auto-import. With `render` the
 * template is compiled too.
 */
export async function loadSfc(
  path: string,
  {
    modules = {},
    globals = {},
    render = false,
  }: {
    modules?: Record<string, unknown>;
    globals?: Record<string, unknown>;
    render?: boolean;
  } = {},
): Promise<VueRuntime.Component> {
  const filename = resolve(process.cwd(), path);
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename });
  const compiled = compileScript(descriptor, {
    id: "test",
    inlineTemplate: render,
  });
  const body = compiled.content
    .replace(
      IMPORT,
      (_statement, typeOnly: string, clause: string, from: string) =>
        typeOnly ? "" : binding(clause.trim(), from),
    )
    .replace(/export default\s+/, "return ")
    /* A function body has no `import.meta`; tests run the client side. */
    .replaceAll("import.meta.server", "false")
    .replaceAll("import.meta.client", "true")
    .replaceAll("import.meta.dev", "false")
    /* A script block may export types, which a function body cannot. */
    .replace(/^export\s+(?=type\s)/gm, "");
  const { code } = await transform(`async () => {\n${body}\n}`, {
    loader: "ts",
    /* Imports that only name types must not survive as values. */
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: false } },
  });
  const names = Object.keys(globals);
  const build = new Function(
    "__modules",
    ...names,
    `return (${code.trim().replace(/;$/, "")})();`,
  ) as (...args: unknown[]) => Promise<VueRuntime.Component>;
  return build({ vue, ...modules }, ...names.map((name) => globals[name]));
}
