import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { parse, compileScript } from "vue/compiler-sfc";
import { describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

const require = createRequire(import.meta.url);

type AnnotationPageSetup = {
  focusSearchInput?: () => void;
  newAnnotationDisabledReason?: string;
  searchInput?: { value: { focus: () => void } | null };
  searchQuery: { value: string };
};

type TemplateProp =
  | { name: string; type: 6 }
  | { arg?: { loc: { source: string } }; name: string; type: 7 };

type TemplateElement = {
  children?: unknown[];
  loc: { source: string };
  props: TemplateProp[];
  tag: string;
  type: 1;
};

const pageFilename = () =>
  resolve(import.meta.dirname, "project/[project]/annotations.vue");

const pageSource = () => readFileSync(pageFilename(), "utf8");

function walkElements(node: unknown, visitor: (node: TemplateElement) => void) {
  if (!node || typeof node !== "object") return;
  const maybeNode = node as { children?: unknown[]; type?: number };

  if (maybeNode.type === 1) {
    visitor(node as TemplateElement);
  }

  for (const child of maybeNode.children ?? []) {
    walkElements(child, visitor);
  }
}

function elementText(node: TemplateElement) {
  return node.loc.source.replace(/\s+/g, " ").trim();
}

function findButtonContaining(text: string) {
  const { descriptor } = parse(pageSource(), { filename: pageFilename() });
  const buttons: TemplateElement[] = [];

  walkElements(descriptor.template?.ast, (node) => {
    if (node.tag === "Button" && elementText(node).includes(text)) {
      buttons.push(node);
    }
  });

  expect(buttons).toHaveLength(1);
  const button = buttons[0];
  if (!button) {
    throw new Error(`Expected to find one Button containing "${text}".`);
  }
  return button;
}

function hasAttribute(node: TemplateElement, name: string) {
  return node.props.some((prop) => prop.type === 6 && prop.name === name);
}

function hasBoundAttribute(node: TemplateElement, name: string) {
  return node.props.some(
    (prop) =>
      prop.type === 7 && prop.name === "bind" && prop.arg?.loc.source === name,
  );
}

function hasEventHandler(node: TemplateElement, name: string) {
  return node.props.some(
    (prop) =>
      prop.type === 7 && prop.name === "on" && prop.arg?.loc.source === name,
  );
}

async function setupAnnotationPage() {
  const { descriptor } = parse(pageSource(), { filename: pageFilename() });
  const compiled = compileScript(descriptor, { id: "annotation-page" });
  const vueModuleUrl = pathToFileURL(require.resolve("vue")).href;
  const testModule = compiled.content
    .replace(
      /import \{ withAsyncContext as _withAsyncContext, defineComponent as _defineComponent \} from 'vue'\n/,
      [
        `import { computed, defineComponent as _defineComponent, ref } from ${JSON.stringify(vueModuleUrl)};`,
        "const _withAsyncContext = (callback) => [callback(), () => {}];",
      ].join("\n"),
    )
    .replace(
      /import \{\n\s*formatTrendChange,\n\s*formatInt,\n\s*formatOptionalPosition,\n\} from "~\/utils\/prototype-format";\n/,
      [
        "const formatTrendChange = (value) => value > 0 ? `↑ +${value}` : value < 0 ? `↓ ${value}` : '0';",
        "const formatInt = (value) => String(value);",
        "const formatOptionalPosition = (value) => value === null ? '—' : String(value);",
      ].join("\n"),
    );

  const transformed = await transform(
    [
      "const definePageMeta = globalThis.__annotationPageDefinePageMeta;",
      "const useRoute = globalThis.__annotationPageUseRoute;",
      "const useAsyncData = globalThis.__annotationPageUseAsyncData;",
      "const useHead = globalThis.__annotationPageUseHead;",
      "const $fetch = globalThis.__annotationPageFetch;",
      testModule,
    ].join("\n"),
    { format: "esm", loader: "ts" },
  );

  const globals = globalThis as typeof globalThis & {
    __annotationPageDefinePageMeta: ReturnType<typeof vi.fn>;
    __annotationPageFetch: ReturnType<typeof vi.fn>;
    __annotationPageUseAsyncData: ReturnType<typeof vi.fn>;
    __annotationPageUseHead: ReturnType<typeof vi.fn>;
    __annotationPageUseRoute: ReturnType<typeof vi.fn>;
  };
  globals.__annotationPageDefinePageMeta = vi.fn();
  globals.__annotationPageFetch = vi.fn();
  globals.__annotationPageUseHead = vi.fn();
  globals.__annotationPageUseRoute = vi.fn(() => ({
    params: { project: "demo-project" },
  }));
  globals.__annotationPageUseAsyncData = vi.fn(async () => ({
    data: ref({
      annotations: [],
      summary: { positive: 0, total: 0, withoutRanking: 0 },
    }),
    pending: ref(false),
    refresh: vi.fn(),
  }));

  const component = await import(
    `data:text/javascript;charset=utf-8,${encodeURIComponent(transformed.code)}`
  );

  const setup = (await component.default.setup(
    {},
    { expose: vi.fn() },
  )) as AnnotationPageSetup;
  await nextTick();
  return setup;
}

describe("project annotation timeline page", () => {
  it("focuses the search field when the Filter control is used", async () => {
    const setup = await setupAnnotationPage();
    const focus = vi.fn();

    expect(typeof setup.focusSearchInput).toBe("function");
    expect(setup.searchInput).toBeDefined();

    setup.searchInput!.value = { focus };
    setup.focusSearchInput!();

    expect(focus).toHaveBeenCalledOnce();
  });

  it("renders Filter as an active control and Neu with explicit disabled semantics", () => {
    const filterButton = findButtonContaining("Filter");
    const newButton = findButtonContaining("Neu");

    expect(hasEventHandler(filterButton, "click")).toBe(true);
    expect(hasBoundAttribute(newButton, "disabled")).toBe(true);
    expect(hasBoundAttribute(newButton, "aria-disabled")).toBe(true);
    expect(hasBoundAttribute(newButton, "title")).toBe(true);
    expect(hasAttribute(newButton, "type")).toBe(true);
  });

  it("adds annotation navigation to the project sidebar", () => {
    const sidebar = readFileSync(
      resolve(import.meta.dirname, "../composables/useAppNav.ts"),
      "utf8",
    );

    expect(sidebar).toContain("/annotations");
    expect(sidebar).toContain("nav.groups.annotations");
    expect(sidebar).toContain("lucide:message-square-text");
  });
});
