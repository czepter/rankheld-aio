import { readFileSync } from "node:fs";

const env = {};
for (const line of readFileSync(
  new URL("../.env", import.meta.url),
  "utf8",
).split("\n")) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const base = env.DATAFORSEO_BASE_URL || "https://api.dataforseo.com";
const auth =
  "Basic " +
  Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString(
    "base64",
  );

const get = async (path) => {
  const r = await fetch(base + path, { headers: { Authorization: auth } });
  return { status: r.status, body: await r.json() };
};

console.log("Account probe via", base);

// tasks_ready = completed tasks NOT yet retrieved by us
const ready = await get("/v3/serp/google/organic/tasks_ready");
console.log("\n== tasks_ready HTTP", ready.status, "==");
const task = ready.body?.tasks?.[0];
console.log("status_code:", task?.status_code, task?.status_message);
const rows = task?.result || [];
console.log("READY (completed, unretrieved) count:", rows.length);
for (const row of rows.slice(0, 15)) {
  console.log(
    `  id=${row.id}  tag=${row.tag}  date=${row.date_posted || row.datetime || "?"}`,
  );
}

// tasks_ready for volume too
const readyVol = await get(
  "/v3/keywords_data/google_ads/search_volume/tasks_ready",
);
console.log(
  "\n== volume tasks_ready ==",
  readyVol.body?.tasks?.[0]?.result?.length ?? 0,
  "ready",
);
