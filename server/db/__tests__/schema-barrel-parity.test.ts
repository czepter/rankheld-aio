import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getTableName, isTable, type Table } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as schema from "#server/db/schema.postgres";

const EXPECTED_TABLE_COUNT = 142;
const EXPECTED_RELATION_COUNT = 10;

const DB_DIR = resolve(process.cwd(), "server/db");
const BARREL_PATH = resolve(DB_DIR, "schema.postgres.ts");
const SCHEMA_DIR = resolve(DB_DIR, "schema");

describe("schema.postgres barrel parity", () => {
  it("keeps schema.postgres.ts as a thin re-export barrel (< 100 lines, no pgTable calls)", () => {
    const source = readFileSync(BARREL_PATH, "utf8");
    const lineCount = source.split("\n").length;

    expect(lineCount).toBeLessThan(100);
    expect(source).not.toMatch(/\bpgTable\s*\(/);
    expect(source).toMatch(/export \* from "\.\/schema\//);
  });

  it("re-exports all expected tables and relations cleanly", () => {
    const entries = Object.entries(schema);
    const tables = entries.filter((entry): entry is [string, Table] =>
      isTable(entry[1]),
    );
    const nonTables = entries.filter(([, value]) => !isTable(value));

    expect(tables).toHaveLength(EXPECTED_TABLE_COUNT);
    expect(nonTables).toHaveLength(EXPECTED_RELATION_COUNT);

    const tableNames = tables.map(([, table]) => getTableName(table));
    expect(new Set(tableNames).size).toBe(EXPECTED_TABLE_COUNT);
    for (const name of tableNames) {
      expect(name).toBeTruthy();
    }
  });

  it("has a strictly acyclic import graph across server/db/schema modules", () => {
    const files = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".ts"));
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const moduleName = file.replace(/\.ts$/, "");
      const content = readFileSync(resolve(SCHEMA_DIR, file), "utf8");
      const deps: string[] = [];
      for (const match of content.matchAll(/from\s+["']\.\/([^"']+)["']/g)) {
        if (match[1]) {
          deps.push(match[1]);
        }
      }
      graph.set(moduleName, deps);
    }

    // Kahn's algorithm: every node must be visited if the graph is a DAG.
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    for (const mod of graph.keys()) {
      inDegree.set(mod, 0);
      dependents.set(mod, []);
    }
    for (const [mod, deps] of graph.entries()) {
      for (const dep of deps) {
        if (!graph.has(dep)) continue;
        inDegree.set(mod, (inDegree.get(mod) ?? 0) + 1);
        dependents.get(dep)!.push(mod);
      }
    }

    const queue = [...inDegree.entries()]
      .filter(([, deg]) => deg === 0)
      .map(([mod]) => mod);
    let visited = 0;

    while (queue.length > 0) {
      const current = queue.shift()!;
      visited++;
      for (const next of dependents.get(current) ?? []) {
        const nextDeg = (inDegree.get(next) ?? 0) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) {
          queue.push(next);
        }
      }
    }

    expect(visited).toBe(graph.size);
  });
});
