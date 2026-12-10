import { db } from "#server/db";

type Unsafe = (query: string, ...rest: unknown[]) => unknown;
type SqlClient = { unsafe: Unsafe; begin: (...args: unknown[]) => unknown };

/**
 * Records every statement the shared postgres-js client sends, including the
 * ones inside transactions, until `stop` is called. Statements are what the
 * server receives: one per `unsafe` call, however the query was built.
 */
export function spyOnStatements() {
  const client = db.$client as unknown as SqlClient;
  const statements: string[] = [];
  const originalUnsafe = client.unsafe;
  const originalBegin = client.begin;

  const record = (target: { unsafe: Unsafe }) => {
    const unsafe = target.unsafe;
    target.unsafe = (query: string, ...rest: unknown[]) => {
      statements.push(query);
      return unsafe.call(target, query, ...rest);
    };
  };

  record(client);
  client.begin = (...args: unknown[]) => {
    const callback = args[args.length - 1];
    if (typeof callback !== "function") {
      return originalBegin.apply(client, args);
    }
    const wrapped = (tx: { unsafe: Unsafe }) => {
      record(tx);
      return callback(tx);
    };
    return originalBegin.apply(client, [...args.slice(0, -1), wrapped]);
  };

  return {
    statements,
    stop() {
      client.unsafe = originalUnsafe;
      client.begin = originalBegin;
    },
  };
}
