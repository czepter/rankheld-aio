#!/usr/bin/env node
// Generalprobe des Wiederanlauf-Tests, ausschließlich mit erfundenen Daten und
// Schlüsseln: baut ein falsches Backup, stellt es über ein Wegwerf-S3
// (rclone serve s3) bereit, lässt den Test laufen und prüft Ausgabe, Reste und
// ob ein Schlüssel irgendwo auftaucht.
//
//   node scripts/restore-drill/rehearse/rehearse.mjs --work <leeres Verzeichnis> [--case <name>,...]

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import postgres from "postgres";

import { runMigrations } from "../../../server/db/run-migrations.ts";
import { LABEL_KEY, pickSubnets } from "../lib.mjs";
import { APP_PROBE, DB_PROBE } from "../probes.mjs";
import { seed } from "./fixtures.mjs";

const run = promisify(execFile);
const big = { maxBuffer: 64 * 1024 * 1024 };
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const REHEARSAL_LABEL = "rankheld.restore-drill-rehearsal";
const DB_IMAGE = "timescale/timescaledb:2.32.3-pg18";
const RCLONE = "rclone/rclone:1.73.0";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const work = resolve(option("work") ?? "");
if (!option("work")) throw new Error("--work <Verzeichnis> fehlt");
const ref = option("ref") ?? "origin/main";
const cases = (
  option("case") ??
  "success,wrong-gsc,wrong-s3,no-backup,broken-dump,cut-dump,missing-raw,sigint,sigterm,kill9"
).split(",");

const docker = async (...a) => (await run("docker", a, big)).stdout.trim();
const startedAt = Date.now();
const id = `probe-${randomBytes(3).toString("hex")}`;
const label = ["--label", `${REHEARSAL_LABEL}=${id}`];
const name = (part) => `rankheld-${id}-${part}`;

const secrets = {
  gscKey: randomBytes(32).toString("hex"),
  s3Key: `FAKEACCESS${randomBytes(8).toString("hex")}`,
  s3Secret: `FAKESECRET${randomBytes(16).toString("hex")}`,
};

async function subnets() {
  const ids = (await docker("network", "ls", "-q")).split("\n");
  const used = await docker(
    "network",
    "inspect",
    "--format",
    "{{range .IPAM.Config}}{{.Subnet}} {{end}}",
    ...ids,
  );
  const routes = JSON.parse(
    (await run("ip", ["-j", "-4", "route", "show", "table", "all"])).stdout,
  );
  return pickSubnets(
    "10.214.0.0/16",
    [...used.split(/\s+/), ...routes.map((r) => r.dst)],
    1,
  );
}

async function buildFixtures() {
  const [subnet] = await subnets();
  const network = name("net");
  await docker("network", "create", ...label, "--subnet", subnet, network);
  const db = name("fixture-db");
  await docker(
    "run",
    "-d",
    "--name",
    db,
    ...label,
    "--network",
    network,
    "--tmpfs",
    "/var/lib/postgresql",
    /* Benutzer wie in docker-compose.coolify.yml: Timescale-Jobs tragen ihn. */
    "-e",
    "POSTGRES_USER=app",
    "-e",
    "POSTGRES_PASSWORD=probe",
    DB_IMAGE,
  );
  for (let i = 0; ; i += 1) {
    try {
      await docker("exec", db, "pg_isready", "-h", "127.0.0.1");
      break;
    } catch (error) {
      if (i > 90) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
  const psql = (database, query) =>
    docker(
      "exec",
      db,
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "app",
      "-d",
      database,
      "-c",
      query,
    );
  await psql("postgres", "drop database app with (force)");
  await psql("postgres", "create database app template template0");
  await psql("app", "create extension timescaledb version '2.27.2'");
  const ip = await docker(
    "inspect",
    "-f",
    "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
    db,
  );
  const url = `postgres://app:probe@${ip}:5432/app`;

  /* Migrationen des Standes, den der Test baut. */
  const source = join(work, "source");
  await mkdir(source, { recursive: true });
  const tar = join(work, "source.tar");
  await run("git", [
    "-C",
    repoRoot,
    "archive",
    "-o",
    tar,
    ref,
    "server/db/migrations",
  ]);
  await run("tar", ["-xf", tar, "-C", source]);
  const cwd = process.cwd();
  process.chdir(source);
  /* Die Hinweise des Migrators stören nur. */
  const { log } = console;
  console.log = () => {};
  await runMigrations(url);
  console.log = log;
  process.chdir(cwd);

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  const { rawFiles, forbidden } = await seed(sql, { gscKey: secrets.gscKey });
  await sql.end();

  const epoch = Math.floor(Date.now() / 1000);
  const dumpName = `pg-dump-app-${epoch}.dmp`;
  await docker(
    "exec",
    db,
    "pg_dump",
    "-U",
    "app",
    "-Fc",
    "-f",
    "/tmp/d.dmp",
    "app",
  );
  const dump = join(work, dumpName);
  await docker("cp", `${db}:/tmp/d.dmp`, dump);
  const dumpBytes = await readFile(dump);

  const archive = async (target, files) => {
    const tree = join(work, `tree-${files.size}`, "serp-raw-volume");
    for (const [key, text] of files) {
      await mkdir(dirname(join(tree, key)), { recursive: true });
      await writeFile(join(tree, key), text);
    }
    await mkdir(dirname(target), { recursive: true });
    await run("tar", ["-czf", target, "-C", dirname(tree), "serp-raw-volume"]);
  };
  const serve = join(work, "serve");
  const rawName = `volume-serp_raw_data-${epoch + 60}.tar.gz`;
  const put = async (bucket, path, bytes) => {
    await mkdir(dirname(join(serve, bucket, path)), { recursive: true });
    await writeFile(join(serve, bucket, path), bytes);
  };
  for (const bucket of [
    "probe-ok",
    "probe-broken",
    "probe-cut",
    "probe-missing",
  ]) {
    await put(
      bucket,
      `datenbank/team-x/${dumpName}`,
      bucket === "probe-broken"
        ? dumpBytes.subarray(0, Math.floor(dumpBytes.length / 2))
        : bucket === "probe-cut"
          ? dumpBytes.subarray(0, Math.floor(dumpBytes.length * 0.97))
          : dumpBytes,
    );
    /* Ein älteres, das nicht gewählt werden darf. */
    await put(
      bucket,
      `datenbank/team-x/pg-dump-app-${epoch - 86400}.dmp`,
      "alt",
    );
    const files = new Map(rawFiles);
    if (bucket === "probe-missing") files.delete(files.keys().next().value);
    await archive(join(serve, bucket, "rohdaten", rawName), files);
  }
  await put("probe-empty", "datenbank/liesmich.txt", "leer");
  await docker("rm", "-f", "-v", db);
  return { forbidden, network, dumpSize: dumpBytes.length };
}

async function startStandIn(network) {
  const s3 = name("s3");
  await docker(
    "create",
    "-i",
    "--name",
    s3,
    ...label,
    "--network",
    network,
    "--tmpfs",
    "/data",
    "--entrypoint",
    "sh",
    RCLONE,
    "-c",
    'IFS= read -r a; IFS= read -r b; export RCLONE_AUTH_KEY="\\"$a,$b\\""; exec rclone serve s3 --addr :9000 /srv',
  );
  await docker("cp", `${join(work, "serve")}/.`, `${s3}:/srv`);
  const child = spawn("docker", ["start", "-ai", s3], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
  });
  child.stdin.write(`${secrets.s3Key}\n${secrets.s3Secret}\n`);
  await new Promise((done) => setTimeout(done, 3000));
  if ((await docker("inspect", "-f", "{{.State.Running}}", s3)) !== "true") {
    throw new Error("Das Probe-S3 läuft nicht");
  }
  return { s3, child };
}

/** Gegenprobe: im Netz mit Ausgang müssen die Sperr-Prüfungen "offen" melden. */
async function probeControl(network) {
  const target = `${name("s3")}:9000`;
  const attach = ["run", "--rm", ...label, "--network", "bridge"];
  const app = await docker(
    ...attach,
    "node:24-alpine",
    "node",
    "-e",
    APP_PROBE,
  );
  const db = await docker(
    ...attach,
    "--entrypoint",
    "sh",
    DB_IMAGE,
    "-c",
    DB_PROBE,
    "sh",
  );
  const host = await docker(
    "run",
    "--rm",
    ...label,
    "--network",
    network,
    "--entrypoint",
    "sh",
    DB_IMAGE,
    "-c",
    DB_PROBE,
    "sh",
    target,
  );
  console.log(
    `Gegenprobe (DNS Internet Host): App ${app} | Datenbank ${db} | Ziel erreichbar ${host}`,
  );
}

/* Alles, worin ein Schlüssel auftauchen könnte, während der Lauf läuft. */
const seen = { ps: new Set(), inspect: new Set(), logs: new Set() };
const sampled = { containers: new Set(), samples: 0 };

async function sample() {
  const ps = await run("ps", ["-eww", "-o", "args"], big);
  for (const line of ps.stdout.split("\n")) seen.ps.add(line);
  const ids = (await docker("ps", "-aq", "--filter", `label=${LABEL_KEY}`))
    .split("\n")
    .filter(Boolean);
  for (const container of ids) {
    try {
      seen.inspect.add(await docker("inspect", container));
      const logs = await run("docker", ["logs", container], big);
      seen.logs.add(logs.stdout + logs.stderr);
      sampled.containers.add(
        await docker("inspect", "-f", "{{.Name}}", container),
      );
    } catch {
      /* gerade entfernt */
    }
  }
  sampled.samples += 1;
}

/* Wann welches Signal kommt: Textstelle der Ausgabe und Wartezeit danach. */
const SIGNALS = {
  sigint: {
    signal: "SIGINT",
    after: "pg_restore läuft",
    delay: 400,
    /* Ein zweites Strg+C darf das Aufräumen nicht abbrechen. */
    again: 500,
  },
  sigterm: { signal: "SIGTERM", after: "App bauen", delay: 60_000 },
  kill9: { signal: "SIGKILL", after: "App bauen", delay: 60_000 },
};

function drill({ bucket = "probe-ok", keys = secrets, network, signal }) {
  const child = spawn(
    process.execPath,
    [
      join(repoRoot, "scripts/restore-drill/restore-drill.mjs"),
      "--s3-endpoint",
      `http://${name("s3")}:9000`,
      "--s3-bucket",
      bucket,
      "--db-prefix",
      "datenbank",
      "--raw-prefix",
      "rohdaten",
      "--ref",
      ref,
      "--rehearsal-s3-network",
      network,
      "--secrets-from-fd",
      "3",
    ],
    {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      detached: true,
    },
  );
  child.stdio[3].end(`${keys.gscKey}\n${keys.s3Key}\n${keys.s3Secret}\n`);
  let output = "";
  let sent = false;
  const onData = (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
    if (signal && !sent && output.includes(signal.after)) {
      sent = true;
      /* An die Prozessgruppe, wie Strg+C im Terminal. */
      const kill = () => process.kill(-child.pid, signal.signal);
      setTimeout(kill, signal.delay);
      if (signal.again) setTimeout(kill, signal.delay + signal.again);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  let active = true;
  const sampling = (async () => {
    while (active) {
      await sample().catch(() => {});
      await new Promise((done) => setTimeout(done, 500));
    }
  })();
  return new Promise((done) => {
    child.on("close", async (code) => {
      active = false;
      await sampling;
      done({ code, output });
    });
  });
}

async function leftovers() {
  const list = async (...a) => (await docker(...a)).split("\n").filter(Boolean);
  const found = [
    ...(await list("ps", "-aq", "--filter", `label=${LABEL_KEY}`)),
    ...(await list(
      "ps",
      "-aq",
      "--filter",
      "name=buildx_buildkit_rankheld-rd-",
    )),
    ...(await list("network", "ls", "-q", "--filter", `label=${LABEL_KEY}`)),
    ...(await list("volume", "ls", "-q", "--filter", `label=${LABEL_KEY}`)),
    ...(await list("volume", "ls", "-q", "--filter", "name=rankheld-rd-")),
    ...(await list("image", "ls", "-q", "--filter", `label=${LABEL_KEY}`)),
    ...(await list("buildx", "ls", "--format", "{{.Name}}")).filter((n) =>
      n.includes("rankheld-rd-"),
    ),
  ];
  return found;
}

/**
 * Sucht im Arbeitsbaum und im Arbeitsverzeichnis in allen Dateien, in /tmp in
 * denen, die seit Beginn der Probe geändert wurden (nur dort können die
 * gerade erst erzeugten Schlüssel stehen).
 */
async function grepFiles(needles) {
  const hits = [];
  let files = 0;
  const skip = new Set(["node_modules", ".git", ".nuxt", ".output"]);
  const walk = async (dir, since) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) await walk(path, since);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = await stat(path);
        if (info.size > 100e6 || info.mtimeMs < since) continue;
        const content = await readFile(path);
        files += 1;
        for (const needle of needles) {
          if (content.includes(needle)) hits.push(path);
        }
      } catch {
        /* nicht lesbar */
      }
    }
  };
  for (const [root, since] of [
    [repoRoot, 0],
    [work, 0],
    ["/tmp", startedAt],
  ]) {
    if (existsSync(root)) await walk(root, since);
  }
  return { hits, files };
}

const EXPECT = {
  success: { code: 0, text: "Wiederanlauf-Test BESTANDEN" },
  "wrong-gsc": { code: 1, text: "NICHT bestanden  Entschlüsselung" },
  "wrong-s3": { code: 1, text: "S3 lehnt die Zugangsdaten ab" },
  "no-backup": { code: 1, text: "Kein Datenbank-Backup gefunden" },
  "broken-dump": { code: 1, text: "beschädigt" },
  "cut-dump": { code: 1, text: "nicht zu Ende lesen" },
  "missing-raw": { code: 1, text: "1 fehlen" },
  sigint: { code: 130, text: "abgebrochen (SIGINT)" },
  sigterm: { code: 143, text: "abgebrochen (SIGTERM)" },
  kill9: { code: null, text: "nichts übrig" },
};

await mkdir(work, { recursive: true });
const pulledHere = [];
for (const image of [RCLONE, DB_IMAGE, "node:24-alpine"]) {
  try {
    await docker("image", "inspect", image);
  } catch {
    pulledHere.push(image);
  }
}
const volumesBefore = new Set((await docker("volume", "ls", "-q")).split("\n"));
const report = [];
let standIn;
let fixtures;
const wrong = {
  "wrong-gsc": { ...secrets, gscKey: randomBytes(32).toString("hex") },
  "wrong-s3": {
    ...secrets,
    s3Secret: `FAKEWRONG${randomBytes(16).toString("hex")}`,
  },
};
try {
  fixtures = await buildFixtures();
  console.log(`Fixture-Dump: ${(fixtures.dumpSize / 1e6).toFixed(1)} MB`);
  standIn = await startStandIn(fixtures.network);
  await probeControl(fixtures.network);
  for (const which of cases) {
    console.log(`\n===== Fall: ${which} =====`);
    const bucket =
      {
        "no-backup": "probe-empty",
        "broken-dump": "probe-broken",
        "cut-dump": "probe-cut",
        "missing-raw": "probe-missing",
      }[which] ?? "probe-ok";
    const result = await drill({
      bucket,
      keys: wrong[which] ?? secrets,
      network: fixtures.network,
      signal: SIGNALS[which],
    });
    const { code } = result;
    if (which === "kill9") {
      const before = await leftovers();
      console.log(`Nach kill -9 liegen ${before.length} Ressourcen herum`);
      const cleaned = await run(process.execPath, [
        join(repoRoot, "scripts/restore-drill/restore-drill.mjs"),
        "cleanup",
      ]);
      console.log(`cleanup: ${cleaned.stdout.trim()}`);
      result.output += cleaned.stdout;
    }
    const { output } = result;
    const expect = EXPECT[which];
    const left = await leftovers();
    const newVolumes = (await docker("volume", "ls", "-q"))
      .split("\n")
      .filter((v) => !volumesBefore.has(v));
    const all = [
      ...Object.values(secrets),
      ...Object.values(wrong).flatMap((k) => Object.values(k)),
    ];
    const leaked = {
      output: all.filter((s) => output.includes(s)).length,
      data: fixtures.forbidden.filter((s) => output.includes(s)).length,
    };
    report.push({
      which,
      code,
      ok: code === expect.code && output.includes(expect.text),
      leftovers: left,
      newVolumes,
      ...leaked,
    });
  }
} finally {
  const all = [
    ...Object.values(secrets),
    ...Object.values(wrong).flatMap((k) => Object.values(k)),
  ];
  console.log("\n===== Bericht =====");
  for (const entry of report) console.log(JSON.stringify(entry));
  for (const [where, set] of Object.entries(seen)) {
    const text = [...set].join("\n");
    console.log(
      `Schlüssel in ${where}: ${all.filter((s) => text.includes(s)).length} Treffer (${text.length} Zeichen geprüft)`,
    );
  }
  console.log(
    `${sampled.samples} Stichproben, Container gesehen: ${[...sampled.containers].map((c) => c.replace(/.*-rd-.{23}-/, "")).join(", ")}`,
  );
  if (standIn) {
    seen.inspect.add(await docker("inspect", standIn.s3));
    const standInInspect = await docker("inspect", standIn.s3);
    console.log(
      `Schlüssel in inspect des Probe-S3: ${all.filter((s) => standInInspect.includes(s)).length} Treffer`,
    );
  }
  const files = await grepFiles(all);
  console.log(
    `Schlüssel in Dateien: ${files.hits.length} Treffer (${files.files} Dateien: Arbeitsbaum und --work vollständig, /tmp seit Probenbeginn) ${files.hits.join(" ")}`,
  );

  /* Nur Eigenes abräumen: alles mit dem Probe-Label. */
  const filter = `label=${REHEARSAL_LABEL}=${id}`;
  for (const container of (await docker("ps", "-aq", "--filter", filter)).split(
    "\n",
  )) {
    if (container) await docker("rm", "-f", "-v", container);
  }
  for (const network of (
    await docker("network", "ls", "-q", "--filter", filter)
  ).split("\n")) {
    if (network) await docker("network", "rm", network);
  }
  for (const image of pulledHere) {
    await docker("image", "rm", image).catch(() => {});
  }
  await rm(work, { recursive: true, force: true });
}
