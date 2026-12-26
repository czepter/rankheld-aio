// Prozess-Aufrufe (immer argv-Listen, nie eine Shell) und das Abräumen.
//
// Kinder laufen in einer eigenen Prozessgruppe: Strg+C im Terminal erreicht nur
// den Orchestrator, der sie selbst beendet. Sonst würde ein zweites Strg+C die
// Docker-Aufrufe des Aufräumens mit abschießen.

import { spawn } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { LABEL_KEY, NAME_PREFIX } from "./lib.mjs";

export class Aborted extends Error {}

/** Meldung, die so wie sie ist ausgegeben werden darf. */
export class DrillError extends Error {}

const running = new Set();
let abortSignal = null;
let cleaning = false;

export const aborted = () => abortSignal;

export function throwIfAborted() {
  if (abortSignal && !cleaning) throw new Aborted(abortSignal);
}

export function startCleaning() {
  cleaning = true;
}

function kill(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    /* schon beendet */
  }
}

export function abort(signal) {
  abortSignal = signal;
  for (const child of running) {
    kill(child, "SIGTERM");
    setTimeout(() => kill(child, "SIGKILL"), 5000).unref();
  }
}

/** Startet ein Kommando; `result` liefert Code und Ausgaben. */
export function start(command, args, { input, keepStdin, pipeFrom } = {}) {
  throwIfAborted();
  const child = spawn(command, args, {
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const own = !cleaning;
  if (own) running.add(child);
  const out = [];
  const err = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stderr.on("data", (chunk) => err.push(chunk));
  child.stdin.on("error", () => {});
  if (pipeFrom) pipeFrom.stdout.pipe(child.stdin);
  else if (!keepStdin) child.stdin.end(input);
  const result = new Promise((resolve) => {
    const done = (code) => {
      running.delete(child);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    };
    child.on("error", () => done(127));
    child.on("close", (code) => done(code ?? 1));
  });
  return { child, result };
}

export async function exec(command, args, options) {
  const result = await start(command, args, options).result;
  throwIfAborted();
  return result;
}

export const docker = (args, options) => exec("docker", args, options);

/** Wie `docker`, bricht aber mit einer Meldung ohne Ausgaben ab. */
export async function must(step, args, options) {
  const result = await docker(args, options);
  if (result.code !== 0) {
    throw new DrillError(`${step} fehlgeschlagen (Exitcode ${result.code}).`);
  }
  return result.stdout.trim();
}

/* ------------------------------------------------------------------ */
/* Zustand und Aufräumen                                               */
/* ------------------------------------------------------------------ */

/** Merkzettel für `cleanup` nach kill -9: welche Images neu geholt wurden. */
export const stateDir = () =>
  join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "rankheld-restore-drill",
  );

const lines = (text) => text.split("\n").filter(Boolean);

async function list(args) {
  return lines((await docker(args)).stdout);
}

async function listBuilders(runId) {
  const names = (await list(["buildx", "ls", "--format", "json"])).map(
    (line) => JSON.parse(line).Name,
  );
  return names.filter((name) =>
    runId ? name === `${NAME_PREFIX}${runId}` : name.startsWith(NAME_PREFIX),
  );
}

async function stateFiles(runId) {
  const files = await readdir(stateDir()).catch(() => []);
  return files
    .filter((file) => file.endsWith(".json"))
    .filter((file) => !runId || file === `${runId}.json`)
    .map((file) => join(stateDir(), file));
}

/** Alles, was zu einem Lauf (oder zu irgendeinem) gehört. */
export async function findResources(runId) {
  const filter = `label=${runId ? `${LABEL_KEY}=${runId}` : LABEL_KEY}`;
  const buildkit = `buildx_buildkit_${NAME_PREFIX}${runId ?? ""}`;
  const unique = (values) => [...new Set(values)];
  return {
    Container: unique([
      ...(await list(["ps", "-aq", "--filter", filter])),
      ...(await list(["ps", "-aq", "--filter", `name=${buildkit}`])),
    ]),
    Builder: await listBuilders(runId),
    Volumes: unique([
      ...(await list(["volume", "ls", "-q", "--filter", filter])),
      ...(await list(["volume", "ls", "-q", "--filter", `name=${buildkit}`])),
    ]),
    Netze: await list(["network", "ls", "-q", "--filter", filter]),
    Images: unique(
      (
        await list([
          "image",
          "ls",
          "--filter",
          filter,
          "--format",
          "{{.Repository}}:{{.Tag}} {{.ID}}",
        ])
      ).map((line) => {
        const [name, id] = line.split(" ");
        return name.includes("<none>") ? id : name;
      }),
    ),
  };
}

/**
 * Entfernt nur, was das Label oder den Namensvorsatz trägt, dazu die Images,
 * die erst für den Lauf geholt wurden. Gibt die Reste zurück.
 */
export async function cleanup(runId) {
  cleaning = true;
  let left = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const found = await findResources(runId);
    for (const id of found.Container) await docker(["rm", "-f", "-v", id]);
    for (const name of found.Builder) {
      await docker(["buildx", "rm", "--force", name]);
    }
    const after = await findResources(runId);
    for (const id of after.Volumes) await docker(["volume", "rm", "-f", id]);
    for (const id of after.Netze) await docker(["network", "rm", id]);
    for (const id of after.Images) await docker(["image", "rm", id]);

    const kept = new Set();
    for (const file of await stateFiles(runId)) {
      const { pulled = [] } = JSON.parse(
        await readFile(file, "utf8").catch(() => "{}"),
      );
      for (const image of pulled) {
        if ((await docker(["image", "inspect", image])).code !== 0) continue;
        if ((await docker(["image", "rm", image])).code !== 0) {
          kept.add(`Image ${image}`);
        }
      }
      if (kept.size === 0) await rm(file, { force: true });
    }

    left = [
      ...Object.entries(await findResources(runId)).flatMap(([kind, ids]) =>
        ids.map((id) => `${kind}: ${id}`),
      ),
      ...kept,
    ];
    if (left.length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return left;
}
