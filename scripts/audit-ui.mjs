#!/usr/bin/env node

import "dotenv/config";

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const config = {
  baseUrl: normalizeBaseUrl(
    process.env.AUDIT_BASE_URL ??
      process.env.BETTER_AUTH_URL ??
      "http://localhost:9999",
  ),
  email: process.env.AUDIT_EMAIL,
  password: process.env.AUDIT_PASSWORD,
  maxPages: Number(process.env.AUDIT_MAX_PAGES ?? 40),
  actionTimeoutMs: Number(process.env.AUDIT_ACTION_TIMEOUT_MS ?? 2500),
  loginStabilizeMs: Number(process.env.AUDIT_LOGIN_STABILIZE_MS ?? 1500),
  includeExternal: process.env.AUDIT_INCLUDE_EXTERNAL === "1",
  outputDir:
    process.env.AUDIT_OUTPUT_DIR ??
    path.join(rootDir, "screenshots", `audit-${timestamp()}`),
};

const missing = ["AUDIT_EMAIL", "AUDIT_PASSWORD"].filter(
  (name) => !process.env[name],
);
if (missing.length > 0) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const results = {
  config: {
    baseUrl: config.baseUrl,
    maxPages: config.maxPages,
    includeExternal: config.includeExternal,
    outputDir: config.outputDir,
  },
  startedAt: new Date().toISOString(),
  login: null,
  pages: [],
  links: [],
  buttons: [],
  selects: [],
  graphics: [],
  console: [],
  responses: [],
  errors: [],
  security: [],
  screenshots: [],
  skipped: [],
};

await mkdir(config.outputDir, { recursive: true });

const browser = await chromium.launch({
  headless: process.env.AUDIT_HEADLESS !== "0",
});
const context = await browser.newContext({
  baseURL: config.baseUrl,
  viewport: { width: 1440, height: 1000 },
  ignoreHTTPSErrors: true,
});

try {
  const page = await newAuditedPage(context, "login");
  await login(page);
  await screenshot(page, "00-after-login");
  if (!results.login?.ok) {
    throw new Error("Login failed; aborting authenticated UI audit.");
  }

  const seeds = await initialSeeds(page);
  await crawl(context, seeds);
} finally {
  results.finishedAt = new Date().toISOString();
  results.summary = summarize(results);
  await writeOutputs();
  await browser.close();
}

function normalizeBaseUrl(value) {
  return value.replace(/\/+$/, "");
}

function timestamp() {
  return new Date().toISOString().replaceAll(":", "-").replace(/\..+$/, "");
}

async function newAuditedPage(context, label) {
  const page = await context.newPage();
  page.setDefaultTimeout(config.actionTimeoutMs);
  page.on("console", (message) => {
    const type = message.type();
    if (["error", "warning"].includes(type)) {
      results.console.push({
        label,
        type,
        text: message.text(),
        url: sanitizeUrl(page.url()),
      });
    }
  });
  page.on("pageerror", (error) => {
    results.errors.push({
      label,
      type: "pageerror",
      text: error.message,
      url: sanitizeUrl(page.url()),
    });
  });
  page.on("response", (response) => {
    const status = response.status();
    if (status >= 400) {
      results.responses.push({
        label,
        status,
        url: sanitizeUrl(response.url()),
      });
    }
  });
  return page;
}

async function login(page) {
  const loginUrl = `${config.baseUrl}/login`;
  await safeGoto(page, loginUrl);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(config.loginStabilizeMs);
  await page.locator("#login-email").fill(config.email);
  await page.locator("#login-password").fill(config.password);
  await Promise.allSettled([
    page.waitForURL((url) => url.href !== loginUrl, {
      timeout: config.actionTimeoutMs,
      waitUntil: "domcontentloaded",
    }),
    page
      .locator(
        'button[type="submit"], button:has-text("Einloggen"), button:has-text("Anmelden")',
      )
      .click(),
  ]);
  await page.waitForLoadState("networkidle").catch(() => {});
  results.login = {
    finalUrl: sanitizeUrl(page.url()),
    ok: !page.url().includes("/login"),
    credentialsInUrl: hasSensitiveQuery(page.url()),
    title: await page.title().catch(() => ""),
  };
  if (hasSensitiveQuery(page.url())) {
    results.security.push({
      kind: "credentials-in-url",
      page: sanitizeUrl(page.url()),
      detail:
        "Login form submission exposed credential fields in the URL query string.",
    });
  }
}

async function initialSeeds(page) {
  const seeds = new Set(["/dashboard", "/account", "/admin"]);

  for (const href of await collectInternalHrefs(page)) {
    seeds.add(href);
  }

  return [...seeds];
}

async function crawl(context, seeds) {
  const queue = [...seeds];
  const visited = new Set();

  while (queue.length > 0 && visited.size < config.maxPages) {
    const next = queue.shift();
    const url = toAbsoluteUrl(next);
    const key = routeKey(url);
    if (visited.has(key)) continue;
    visited.add(key);

    const page = await newAuditedPage(context, key);
    try {
      const pageResult = await auditPage(page, url);
      for (const href of pageResult.internalHrefs) {
        const hrefKey = routeKey(toAbsoluteUrl(href));
        if (
          !visited.has(hrefKey) &&
          queue.length + visited.size < config.maxPages
        ) {
          queue.push(href);
        }
      }
    } catch (error) {
      results.errors.push({
        label: key,
        type: "audit-page",
        text: error instanceof Error ? error.message : String(error),
        url: sanitizeUrl(url),
      });
    } finally {
      await page.close().catch(() => {});
    }
  }
}

async function auditPage(page, url) {
  const response = await safeGoto(page, url);
  await page.waitForLoadState("networkidle").catch(() => {});
  const loadedUrl = sanitizeUrl(page.url());
  const title = await page.title().catch(() => "");
  const pageStatus = {
    url,
    loadedUrl,
    status: response?.status() ?? null,
    title,
  };
  results.pages.push(pageStatus);

  await screenshot(page, pageScreenshotName(results.pages.length, loadedUrl));

  const graphics = await collectGraphics(page);
  for (const graphic of graphics) {
    results.graphics.push({ page: loadedUrl, ...graphic });
  }

  if (pageStatus.status && pageStatus.status >= 400) {
    return { internalHrefs: [] };
  }

  const targets = await collectInteractives(page);
  const internalHrefs = [];

  for (const link of targets.links) {
    const classified = classifyHref(link.href);
    results.links.push({
      page: loadedUrl,
      text: link.text,
      href: sanitizeUrl(link.href),
      selector: link.selector,
      classification: classified.type,
      status: "queued",
    });

    if (classified.type === "internal-route") {
      internalHrefs.push(classified.path);
      await testLink(contextFromPage(page), loadedUrl, link, classified.path);
    } else if (classified.type === "external" && config.includeExternal) {
      await testExternalLink(contextFromPage(page), loadedUrl, link.href);
    } else {
      results.skipped.push({
        page: loadedUrl,
        kind: "link",
        text: link.text,
        href: sanitizeUrl(link.href),
        reason: classified.reason,
      });
    }
  }

  for (const button of targets.buttons) {
    if (isSessionChangingButton(button)) {
      results.skipped.push({
        page: loadedUrl,
        kind: "button",
        text: button.text,
        reason: "session-changing action skipped by default",
      });
      continue;
    }
    await testButton(contextFromPage(page), loadedUrl, button);
  }

  for (const select of targets.selects) {
    await testSelect(contextFromPage(page), loadedUrl, select);
  }

  return { internalHrefs };
}

function contextFromPage(page) {
  return page.context();
}

async function testLink(context, sourceUrl, link, pathName) {
  const page = await newAuditedPage(context, `link:${pathName}`);
  try {
    const response = await safeGoto(page, toAbsoluteUrl(pathName));
    await page.waitForLoadState("networkidle").catch(() => {});
    const finalUrl = sanitizeUrl(page.url());
    const status = response?.status() ?? null;
    const errorLike = await hasErrorLikeContent(page);
    updateLink(link, sourceUrl, {
      status:
        status === 429
          ? "rate-limited"
          : status && status >= 400
            ? "broken"
            : errorLike
              ? "error-page"
              : "ok",
      finalUrl,
      httpStatus: status,
      errorLike,
    });
  } catch (error) {
    updateLink(link, sourceUrl, {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await page.close().catch(() => {});
  }
}

async function testExternalLink(context, sourceUrl, href) {
  const page = await newAuditedPage(context, `external:${href}`);
  try {
    const response = await page.goto(href, {
      waitUntil: "domcontentloaded",
      timeout: config.actionTimeoutMs,
    });
    results.links.push({
      page: sourceUrl,
      href: sanitizeUrl(href),
      classification: "external-checked",
      status: response?.status() && response.status() >= 400 ? "broken" : "ok",
      httpStatus: response?.status() ?? null,
    });
  } catch (error) {
    results.links.push({
      page: sourceUrl,
      href: sanitizeUrl(href),
      classification: "external-checked",
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await page.close().catch(() => {});
  }
}

async function testButton(context, sourceUrl, button) {
  const page = await newAuditedPage(
    context,
    `button:${button.text || button.selector}`,
  );
  try {
    const response = await safeGoto(page, sourceUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    const status = response?.status() ?? null;
    if (status && status >= 400) {
      results.buttons.push({
        page: sourceUrl,
        text: button.text,
        selector: button.selector,
        status: "blocked-by-http-status",
        httpStatus: status,
      });
      return;
    }
    await markInteractives(page);

    const target = page.locator(`[data-audit-id="${button.auditId}"]`);
    if ((await target.count()) !== 1) {
      results.buttons.push({
        page: sourceUrl,
        text: button.text,
        selector: button.selector,
        status: "missing-on-reload",
      });
      return;
    }

    const before = await pageState(page);
    const beforeErrors = results.errors.length + results.console.length;
    await target.click({ timeout: config.actionTimeoutMs }).catch((error) => {
      throw new Error(`click failed: ${error.message}`);
    });
    await page
      .waitForLoadState("networkidle", { timeout: 1000 })
      .catch(() => {});
    await page.waitForTimeout(350);
    const after = await pageState(page);
    const screenshotPath = await screenshot(
      page,
      `button-${safeFilePart(button.text || button.auditId)}-${results.buttons.length + 1}`,
    );

    const changed =
      before.url !== after.url ||
      before.bodyHash !== after.bodyHash ||
      before.overlayCount !== after.overlayCount ||
      before.focused !== after.focused;
    const sensitiveQuery = hasSensitiveQuery(after.rawUrl);
    const newErrors =
      results.errors.length + results.console.length - beforeErrors;

    results.buttons.push({
      page: sourceUrl,
      text: button.text,
      selector: button.selector,
      status: sensitiveQuery
        ? "credentials-in-url"
        : changed
          ? "ok"
          : "no-observed-effect",
      before,
      after,
      newErrors,
      screenshot: screenshotPath,
    });
    if (sensitiveQuery) {
      results.security.push({
        kind: "credentials-in-url",
        page: after.url,
        detail: `Button "${button.text || button.selector}" exposed form fields in the URL query string.`,
      });
    }
  } catch (error) {
    results.buttons.push({
      page: sourceUrl,
      text: button.text,
      selector: button.selector,
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await page.close().catch(() => {});
  }
}

async function testSelect(context, sourceUrl, select) {
  const page = await newAuditedPage(
    context,
    `select:${select.label || select.selector}`,
  );
  try {
    const response = await safeGoto(page, sourceUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    const status = response?.status() ?? null;
    if (status && status >= 400) {
      results.selects.push({
        page: sourceUrl,
        label: select.label,
        selector: select.selector,
        status: "blocked-by-http-status",
        httpStatus: status,
      });
      return;
    }

    await markInteractives(page);

    const target = page.locator(`[data-audit-id="${select.auditId}"]`);
    if ((await target.count()) !== 1) {
      results.selects.push({
        page: sourceUrl,
        label: select.label,
        selector: select.selector,
        status: "missing-on-reload",
      });
      return;
    }

    const currentValue = await target.inputValue();
    const nextValue = await target
      .locator("option")
      .evaluateAll((options, value) => {
        const option = options.find(
          (item) => item.value && item.value !== value,
        );
        return option?.value ?? null;
      }, currentValue);

    if (!nextValue) {
      results.selects.push({
        page: sourceUrl,
        label: select.label,
        selector: select.selector,
        status: "single-option",
      });
      return;
    }

    const before = await pageState(page);
    await target.selectOption(nextValue, { timeout: config.actionTimeoutMs });
    await page
      .waitForLoadState("networkidle", { timeout: 1000 })
      .catch(() => {});
    await page.waitForTimeout(350);
    const after = await pageState(page);
    const screenshotPath = await screenshot(
      page,
      `select-${safeFilePart(select.label || select.auditId)}-${results.selects.length + 1}`,
    );

    const changed =
      before.url !== after.url ||
      before.bodyHash !== after.bodyHash ||
      before.focused !== after.focused;

    results.selects.push({
      page: sourceUrl,
      label: select.label,
      selector: select.selector,
      from: currentValue,
      to: nextValue,
      status: changed ? "ok" : "no-observed-effect",
      before,
      after,
      screenshot: screenshotPath,
    });
  } catch (error) {
    results.selects.push({
      page: sourceUrl,
      label: select.label,
      selector: select.selector,
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await page.close().catch(() => {});
  }
}

async function safeGoto(page, url) {
  return page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: Number(process.env.AUDIT_NAV_TIMEOUT_MS ?? 8000),
  });
}

async function collectInternalHrefs(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      return await page.evaluate((base) => {
        return [...document.querySelectorAll("a[href]")]
          .map((anchor) => anchor.href)
          .filter((href) => href.startsWith(base))
          .map((href) => new URL(href).pathname + new URL(href).search);
      }, config.baseUrl);
    } catch (error) {
      if (!String(error).includes("Execution context was destroyed")) {
        throw error;
      }
      await page.waitForTimeout(500);
    }
  }
  return [];
}

async function collectInteractives(page) {
  await markInteractives(page);
  return page.evaluate(() => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.visibility !== "hidden" &&
        style.display !== "none" &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    const selectorFor = (element) => {
      if (element.id) return `#${CSS.escape(element.id)}`;
      if (element.dataset.auditId)
        return `[data-audit-id="${element.dataset.auditId}"]`;
      return element.tagName.toLowerCase();
    };

    const links = [...document.querySelectorAll("a[href]")]
      .filter(visible)
      .map((element) => ({
        auditId: element.dataset.auditId,
        selector: selectorFor(element),
        text: element.textContent.trim().replace(/\s+/g, " ").slice(0, 120),
        href: element.href,
      }));

    const buttons = [
      ...document.querySelectorAll(
        'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]',
      ),
    ]
      .filter(visible)
      .filter((element) => !element.closest("a[href]"))
      .map((element) => ({
        auditId: element.dataset.auditId,
        selector: selectorFor(element),
        text: (
          element.innerText ||
          element.value ||
          element.getAttribute("aria-label") ||
          ""
        )
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 120),
        disabled:
          element.disabled === true ||
          element.getAttribute("aria-disabled") === "true",
        type: element.getAttribute("type") || element.type || "",
        hasForm: Boolean(element.closest("form")),
        formMethod:
          element.closest("form")?.getAttribute("method") ||
          element.closest("form")?.method ||
          "",
      }))
      .filter((button) => !button.disabled);

    const selects = [...document.querySelectorAll("select")]
      .filter(visible)
      .map((element) => ({
        auditId: element.dataset.auditId,
        selector: selectorFor(element),
        label: (
          element.closest("label")?.textContent ||
          element.getAttribute("aria-label") ||
          element.id ||
          ""
        )
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 120),
        disabled:
          element.disabled === true ||
          element.getAttribute("aria-disabled") === "true",
      }))
      .filter((select) => !select.disabled);

    return { links, buttons, selects };
  });
}

async function markInteractives(page) {
  await page.evaluate(() => {
    let index = 0;
    for (const element of document.querySelectorAll(
      'a[href], button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"], select',
    )) {
      element.setAttribute("data-audit-id", `audit-${index++}`);
    }
  });
}

async function collectGraphics(page) {
  return page.evaluate(() => {
    const images = [...document.images].map((image) => ({
      kind: "img",
      src: image.currentSrc || image.src,
      alt: image.alt,
      ok: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
      width: image.naturalWidth,
      height: image.naturalHeight,
    }));

    const svg = [...document.querySelectorAll("svg")].map((element) => {
      const rect = element.getBoundingClientRect();
      const hasContent =
        element.childElementCount > 0 || !!element.textContent.trim();
      return {
        kind: "svg",
        label:
          element.getAttribute("aria-label") ||
          element.closest("button")?.getAttribute("aria-label") ||
          "",
        ok: rect.width > 0 && rect.height > 0 && hasContent,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    });

    const canvases = [...document.querySelectorAll("canvas")].map((canvas) => {
      const context = canvas.getContext("2d");
      let nonEmpty;
      try {
        const data = context?.getImageData(
          0,
          0,
          Math.min(canvas.width, 50),
          Math.min(canvas.height, 50),
        ).data;
        nonEmpty = data ? data.some((value) => value !== 0) : true;
      } catch {
        nonEmpty = true;
      }
      return {
        kind: "canvas",
        ok: canvas.width > 0 && canvas.height > 0 && nonEmpty,
        width: canvas.width,
        height: canvas.height,
      };
    });

    return [...images, ...svg, ...canvases];
  });
}

function classifyHref(href) {
  if (!href) return { type: "empty", reason: "empty href" };
  if (href.startsWith("mailto:") || href.startsWith("tel:")) {
    return { type: "contact", reason: "mailto/tel skipped" };
  }
  const url = new URL(href, config.baseUrl);
  if (url.origin !== new URL(config.baseUrl).origin) {
    return { type: "external", reason: "external skipped by default" };
  }
  if (url.pathname.startsWith("/api/")) {
    return { type: "api", reason: "api/oauth trigger skipped by default" };
  }
  return { type: "internal-route", path: `${url.pathname}${url.search}` };
}

function isSessionChangingButton(button) {
  const text = button.text || "";
  return (
    /^(abmelden|sign out|log out)$/i.test(text) ||
    /^(speichern|loeschen|löschen|delete|save|submit|registrieren|zuruecksetzen|zurücksetzen|passwort)/i.test(
      text,
    ) ||
    (button.hasForm &&
      ["submit", "reset"].includes(String(button.type).toLowerCase())) ||
    ["post", "put", "patch", "delete"].includes(
      String(button.formMethod).toLowerCase(),
    )
  );
}

function updateLink(link, page, patch) {
  const found = [...results.links]
    .reverse()
    .find(
      (item) =>
        item.page === page &&
        item.href === sanitizeUrl(link.href) &&
        item.text === link.text,
    );
  if (found) Object.assign(found, patch);
}

async function hasErrorLikeContent(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText?.slice(0, 2000).toLowerCase() ?? "";
    return (
      text.includes("project not found") ||
      text.includes("page not found") ||
      text.includes("404") ||
      text.includes("500")
    );
  });
}

async function pageState(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
    }
    const overlays = document.querySelectorAll(
      '[role="dialog"], [role="menu"], [data-reka-popper-content-wrapper], [data-state="open"]',
    );
    return {
      rawUrl: location.href,
      url: location.href.replace(
        /([?&](?:email|password|token|code|secret)=)[^&#]*/gi,
        "$1<redacted>",
      ),
      bodyHash: hash,
      overlayCount: overlays.length,
      focused: document.activeElement
        ? `${document.activeElement.tagName.toLowerCase()}#${document.activeElement.id || ""}`
        : "",
    };
  });
}

async function screenshot(page, name) {
  const fileName = `${safeFilePart(name)}.png`;
  const filePath = path.join(config.outputDir, fileName);
  await page.screenshot({ path: filePath, fullPage: true }).catch(() => null);
  if (existsSync(filePath)) {
    results.screenshots.push(relative(filePath));
    return relative(filePath);
  }
  return null;
}

function pageScreenshotName(index, url) {
  const parsed = new URL(url);
  return `${String(index).padStart(2, "0")}-${parsed.pathname}${parsed.search}`;
}

function toAbsoluteUrl(value) {
  return new URL(value, config.baseUrl).href;
}

function routeKey(value) {
  const url = new URL(value, config.baseUrl);
  return `${url.pathname}${url.search}`;
}

function safeFilePart(value) {
  return (
    String(value)
      .replace(/^https?:\/\//, "")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "item"
  );
}

function relative(filePath) {
  return path.relative(rootDir, filePath);
}

function summarize(report) {
  const brokenLinks = report.links.filter((link) =>
    ["broken", "error", "error-page"].includes(link.status),
  );
  const deadButtons = report.buttons.filter((button) =>
    [
      "no-observed-effect",
      "error",
      "missing-on-reload",
      "credentials-in-url",
    ].includes(button.status),
  );
  const deadSelects = report.selects.filter((select) =>
    ["no-observed-effect", "error", "missing-on-reload"].includes(
      select.status,
    ),
  );
  const brokenGraphics = report.graphics.filter(
    (graphic) => graphic.ok === false,
  );
  const rateLimited = [
    ...report.links.filter((link) => link.status === "rate-limited"),
    ...report.buttons.filter(
      (button) => button.status === "blocked-by-http-status",
    ),
    ...report.pages.filter((page) => page.status === 429),
  ];
  return {
    pagesVisited: report.pages.length,
    linksChecked: report.links.filter((link) => link.status !== "queued")
      .length,
    buttonsChecked: report.buttons.length,
    selectsChecked: report.selects.length,
    screenshots: report.screenshots.length,
    loginOk: report.login?.ok === true,
    securityFindings: report.security.length,
    brokenLinks: brokenLinks.length,
    deadButtons: deadButtons.length,
    deadSelects: deadSelects.length,
    rateLimited: rateLimited.length,
    brokenGraphics: brokenGraphics.length,
    consoleWarningsOrErrors: report.console.length,
    failedResponses: report.responses.length,
    pageErrors: report.errors.length,
  };
}

async function writeOutputs() {
  const jsonPath = path.join(config.outputDir, "report.json");
  const markdownPath = path.join(config.outputDir, "report.md");
  await writeFile(jsonPath, JSON.stringify(results, null, 2));
  await writeFile(markdownPath, markdownReport(results));
  console.log(`UI audit written to ${relative(markdownPath)}`);
  console.log(JSON.stringify(results.summary, null, 2));
}

function markdownReport(report) {
  const lines = [];
  lines.push("# UI Audit Report");
  lines.push("");
  lines.push(`Base URL: ${report.config.baseUrl}`);
  lines.push(`Started: ${report.startedAt}`);
  lines.push(`Finished: ${report.finishedAt}`);
  lines.push("");
  lines.push("## Summary");
  for (const [key, value] of Object.entries(report.summary)) {
    lines.push(`- ${key}: ${value}`);
  }
  lines.push("");
  lines.push("## Login");
  lines.push(`- ok: ${report.login?.ok}`);
  lines.push(`- finalUrl: ${report.login?.finalUrl}`);
  lines.push(`- credentialsInUrl: ${report.login?.credentialsInUrl}`);
  lines.push("");
  lines.push("## Broken Links");
  for (const link of report.links.filter((item) =>
    ["broken", "error", "error-page"].includes(item.status),
  )) {
    lines.push(
      `- ${link.status}: ${link.text || link.href} (${link.href}) on ${link.page}`,
    );
  }
  lines.push("");
  lines.push("## Buttons With No Observed Effect Or Errors");
  for (const button of report.buttons.filter((item) =>
    [
      "no-observed-effect",
      "error",
      "missing-on-reload",
      "credentials-in-url",
    ].includes(item.status),
  )) {
    lines.push(
      `- ${button.status}: "${button.text || button.selector}" on ${button.page}`,
    );
  }
  lines.push("");
  lines.push("## Selects With No Observed Effect Or Errors");
  for (const select of report.selects.filter((item) =>
    ["no-observed-effect", "error", "missing-on-reload"].includes(item.status),
  )) {
    lines.push(
      `- ${select.status}: "${select.label || select.selector}" on ${select.page}`,
    );
  }
  lines.push("");
  lines.push("## Security Findings");
  for (const item of report.security) {
    lines.push(`- ${item.kind}: ${item.detail} (${item.page})`);
  }
  lines.push("");
  lines.push("## Rate Limited / Blocked By HTTP Status");
  for (const link of report.links.filter(
    (item) => item.status === "rate-limited",
  )) {
    lines.push(
      `- link: ${link.text || link.href} (${link.href}) on ${link.page}`,
    );
  }
  for (const button of report.buttons.filter(
    (item) => item.status === "blocked-by-http-status",
  )) {
    lines.push(
      `- button: "${button.text || button.selector}" on ${button.page} (${button.httpStatus})`,
    );
  }
  for (const page of report.pages.filter((item) => item.status === 429)) {
    lines.push(`- page: ${page.url} (${page.status})`);
  }
  lines.push("");
  lines.push("## Broken Graphics");
  for (const graphic of report.graphics.filter((item) => item.ok === false)) {
    lines.push(
      `- ${graphic.kind}: ${graphic.src || graphic.label || "(unlabelled)"} on ${graphic.page}`,
    );
  }
  lines.push("");
  lines.push("## Console / Page Errors");
  for (const item of [...report.console, ...report.errors]) {
    lines.push(`- ${item.type}: ${item.text} (${item.url})`);
  }
  lines.push("");
  lines.push("## Failed Responses");
  for (const item of report.responses) {
    lines.push(`- ${item.status}: ${item.url} (${item.label})`);
  }
  lines.push("");
  lines.push("## Screenshots");
  for (const shot of report.screenshots) {
    lines.push(`- ${shot}`);
  }
  lines.push("");
  lines.push("## Skipped");
  for (const item of report.skipped) {
    lines.push(`- ${item.kind}: ${item.text || item.href} (${item.reason})`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function sanitizeUrl(value) {
  if (!value) return value;
  return String(value).replace(
    /([?&](?:email|password|token|code|secret)=)[^&#]*/gi,
    "$1<redacted>",
  );
}

function hasSensitiveQuery(value) {
  if (!value) return false;
  const url = new URL(value, config.baseUrl);
  return ["email", "password", "token", "code", "secret"].some((key) =>
    url.searchParams.has(key),
  );
}
