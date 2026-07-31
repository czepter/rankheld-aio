import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import sharp from "sharp";

const repoRoot = process.cwd();
const routeMapPath = path.join(
  repoRoot,
  "scripts/visual/prototype-route-map.json",
);
const outputDir = path.join(repoRoot, ".tmp/visual-regression");
const chromeBin =
  process.env.CHROME_BIN ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const baseUrl = (process.env.NUXT_BASE_URL || "http://localhost:9999").replace(
  /\/$/,
  "",
);
const visualPrototypeBypass =
  process.env.NUXT_PUBLIC_VISUAL_PROTOTYPE_BYPASS === "1" ||
  process.env.NUXT_PUBLIC_VISUAL_PROTOTYPE_BYPASS === "true";

async function main() {
  await ensureChromeExecutable(chromeBin);
  await mkdir(outputDir, { recursive: true });

  const routeMap = JSON.parse(await readFile(routeMapPath, "utf8"));
  if (!Array.isArray(routeMap)) {
    throw new Error(`Expected ${routeMapPath} to contain a JSON array.`);
  }

  const results = [];
  for (const entry of routeMap) {
    validateEntry(entry);

    const prototypePath = path.join(repoRoot, entry.prototype);
    const prototypeUrl = pathToFileURL(prototypePath).href;
    const appUrl = withVisualPrototypeBypass(`${baseUrl}${entry.route}`);
    const prototypeOutput = path.join(outputDir, `${entry.name}-prototype.png`);
    const appOutput = path.join(outputDir, `${entry.name}-app.png`);
    const metricsOutput = path.join(outputDir, `${entry.name}-metrics.json`);

    await assertAppRouteReachable(appUrl, entry.name);

    await renderScreenshot({
      name: `${entry.name} prototype`,
      url: prototypeUrl,
      outputPath: prototypeOutput,
      width: entry.width,
      height: entry.height,
    });
    await renderScreenshot({
      name: `${entry.name} app`,
      url: appUrl,
      outputPath: appOutput,
      width: entry.width,
      height: entry.height,
    });

    await assertDimensions(prototypeOutput, entry.width, entry.height);
    await assertDimensions(appOutput, entry.width, entry.height);

    const metrics = await compareImages(prototypeOutput, appOutput, entry);
    await writeFile(metricsOutput, `${JSON.stringify(metrics, null, 2)}\n`);
    results.push({ ...entry, prototypeOutput, appOutput, metrics });

    console.log(
      `${entry.name}: rmse=${metrics.rmse.toFixed(4)} changedPct=${metrics.changedPct.toFixed(2)}`,
    );
  }

  await createComparisonSheet(
    results,
    path.join(outputDir, "comparison-sheet.png"),
  );
  console.log(
    `Visual comparison artifacts written to ${path.relative(repoRoot, outputDir)}`,
  );
}

function validateEntry(entry) {
  const required = ["name", "prototype", "route", "width", "height"];
  for (const field of required) {
    if (entry[field] === undefined) {
      throw new Error(`Route map entry is missing required field "${field}".`);
    }
  }
}

async function ensureChromeExecutable(bin) {
  try {
    await access(bin, constants.X_OK);
  } catch (error) {
    throw new Error(
      `Cannot execute Chrome at "${bin}". Set CHROME_BIN to a valid Chrome or Chromium executable.\n${error.message}`,
      { cause: error },
    );
  }
}

async function assertAppRouteReachable(url, name) {
  let response;
  try {
    response = await fetch(url, { redirect: "manual" });
  } catch (error) {
    throw new Error(
      `Cannot reach ${name} app route at ${url}. Start the Nuxt app on ${baseUrl} or set NUXT_BASE_URL.\n${error.message}`,
      { cause: error },
    );
  }

  const location = response.headers.get("location") ?? "";
  if (response.status >= 300 && response.status < 400) {
    throw new Error(
      `App route ${name} redirected from ${url} to ${location}. Visual comparison needs an authenticated session or an explicit visual auth bypass.`,
    );
  }

  if (!response.ok) {
    throw new Error(
      `App route ${name} returned HTTP ${response.status} for ${url}.`,
    );
  }
}

function withVisualPrototypeBypass(url) {
  if (!visualPrototypeBypass) return url;

  const nextUrl = new URL(url);
  nextUrl.searchParams.set("visual-prototype", "1");
  return nextUrl.toString();
}

async function renderScreenshot({ name, url, outputPath, width, height }) {
  const userDataDir = path.join(
    outputDir,
    `.chrome-${path.basename(outputPath, ".png")}`,
  );
  await rm(outputPath, { force: true });
  await rm(userDataDir, { recursive: true, force: true });
  await mkdir(userDataDir, { recursive: true });

  const args = [
    "--headless=new",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    "--virtual-time-budget=3000",
    `--screenshot=${outputPath}`,
    url,
  ];

  let child;
  let exited = false;
  let closeError;
  let screenshotReady = false;
  const closePromise = new Promise((resolve, reject) => {
    child = spawn(chromeBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      reject(
        new Error(`Failed to execute Chrome for ${name}: ${error.message}`),
      );
    });
    child.on("close", (code, signal) => {
      exited = true;
      if (code === 0 || screenshotReady) {
        resolve({ code, signal, stdout, stderr });
        return;
      }
      closeError = new Error(
        `Chrome failed while rendering ${name} (${url}) with exit code ${code ?? signal}.\n${stderr.trim()}`,
      );
      reject(closeError);
    });
  });

  try {
    const result = await Promise.race([
      waitForScreenshot(outputPath, width, height, 30000).then(
        () => "screenshot",
      ),
      closePromise.then(() => "closed"),
      delay(30000).then(() => {
        throw new Error(`Timed out while rendering ${name} (${url}).`);
      }),
    ]);
    if (result === "closed") {
      await waitForScreenshot(outputPath, width, height, 5000);
    } else {
      screenshotReady = true;
    }
  } finally {
    if (child && !exited) {
      child.kill("SIGTERM");
      await Promise.race([closePromise.catch(() => undefined), delay(2000)]);
      if (!exited) {
        child.kill("SIGKILL");
        await Promise.race([closePromise.catch(() => undefined), delay(2000)]);
      }
    }
  }

  await rm(userDataDir, { recursive: true, force: true });

  if (closeError && !screenshotReady) throw closeError;
}

async function waitForScreenshot(
  imagePath,
  expectedWidth,
  expectedHeight,
  timeoutMs,
) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const metadata = await sharp(imagePath).metadata();
      if (
        metadata.width === expectedWidth &&
        metadata.height === expectedHeight
      ) {
        return;
      }
      throw new Error(
        `Image dimension mismatch for ${path.relative(repoRoot, imagePath)}: expected ${expectedWidth}x${expectedHeight}, got ${metadata.width}x${metadata.height}.`,
      );
    } catch (error) {
      if (error.message?.startsWith("Image dimension mismatch")) {
        throw error;
      }
      // Chrome creates the file asynchronously; keep polling until it is readable.
    }
    await delay(100);
  }
  throw new Error(
    `Chrome did not create ${path.relative(repoRoot, imagePath)} within ${timeoutMs}ms.`,
  );
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function assertDimensions(imagePath, expectedWidth, expectedHeight) {
  const metadata = await sharp(imagePath).metadata();
  if (metadata.width !== expectedWidth || metadata.height !== expectedHeight) {
    throw new Error(
      `Image dimension mismatch for ${path.relative(repoRoot, imagePath)}: expected ${expectedWidth}x${expectedHeight}, got ${metadata.width}x${metadata.height}.`,
    );
  }
}

async function compareImages(prototypeOutput, appOutput, entry) {
  const [prototypeRaw, appRaw] = await Promise.all([
    sharp(prototypeOutput).removeAlpha().raw().toBuffer(),
    sharp(appOutput).removeAlpha().raw().toBuffer(),
  ]);

  if (prototypeRaw.length !== appRaw.length) {
    throw new Error(
      `Cannot compare ${entry.name}: raw image buffers have different lengths.`,
    );
  }

  let squaredError = 0;
  let changedPixels = 0;
  const channels = 3;
  const pixelCount = entry.width * entry.height;
  for (let offset = 0; offset < prototypeRaw.length; offset += channels) {
    let pixelChanged = false;
    for (let channel = 0; channel < channels; channel += 1) {
      const delta = prototypeRaw[offset + channel] - appRaw[offset + channel];
      squaredError += delta * delta;
      if (delta !== 0) {
        pixelChanged = true;
      }
    }
    if (pixelChanged) {
      changedPixels += 1;
    }
  }

  return {
    name: entry.name,
    prototype: entry.prototype,
    route: entry.route,
    width: entry.width,
    height: entry.height,
    rmse: Math.sqrt(squaredError / prototypeRaw.length),
    changedPct: (changedPixels / pixelCount) * 100,
    changedPixels,
    totalPixels: pixelCount,
  };
}

async function createComparisonSheet(results, outputPath) {
  const gap = 24;
  const labelHeight = 36;
  const rowGap = 28;
  const sheetWidth = Math.max(
    ...results.map((result) => result.width * 2 + gap),
  );
  const sheetHeight =
    results.reduce(
      (total, result) => total + labelHeight + result.height + rowGap,
      0,
    ) - rowGap;
  const composites = [];
  let top = 0;

  for (const result of results) {
    const labelSvg = Buffer.from(`
      <svg width="${sheetWidth}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#111827"/>
        <text x="12" y="23" font-family="Arial, sans-serif" font-size="16" fill="#f9fafb">${escapeXml(result.name)} prototype</text>
        <text x="${result.width + gap + 12}" y="23" font-family="Arial, sans-serif" font-size="16" fill="#f9fafb">${escapeXml(result.name)} app | rmse ${result.metrics.rmse.toFixed(2)} | changed ${result.metrics.changedPct.toFixed(2)}%</text>
      </svg>
    `);

    composites.push({ input: labelSvg, left: 0, top });
    top += labelHeight;
    composites.push({ input: result.prototypeOutput, left: 0, top });
    composites.push({ input: result.appOutput, left: result.width + gap, top });
    top += result.height + rowGap;
  }

  await sharp({
    create: {
      width: sheetWidth,
      height: sheetHeight,
      channels: 4,
      background: "#f3f4f6",
    },
  })
    .composite(composites)
    .png()
    .toFile(outputPath);
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
