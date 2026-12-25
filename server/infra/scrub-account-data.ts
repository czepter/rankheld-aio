/*
 * Account data that must not reach the error tracker: e-mail addresses, the
 * names people give themselves, user ids, and every value a database error
 * quotes back. Applied by `scrubEvent()` in sentry.ts, the last step before an
 * event leaves the process, so it covers the server and the worker alike.
 *
 * The rules are shape-based on purpose. A name in free text cannot be told
 * apart from any other word, so values are removed wherever their position
 * marks them as data: SQL parameters, the values in a Postgres detail text,
 * the value of a structured `email` / `userId` field. What a developer needs
 * to find the cause stays: the SQL with its placeholders, the error code, the
 * table, column and constraint, the exception type, the stack.
 */

const EMAIL_MARK = "[email]";
const USER_MARK = "[user]";
const VALUE_MARK = "[REDACTED]";

/*
 * `@` as itself, percent-encoded once (`%40`) or twice (`%2540`). The local
 * part may hold `%` for an address that was encoded as a whole, but not an
 * encoded separator, so a path in front of it survives. Bounded lengths keep
 * a long string without separators linear.
 */
const EMAIL =
  /(?<!%(?:25)*[0-9A-F]?)(?:[\w.+-]|%(?!(?:25)*(?:2F|3A|3B|3D|3F|26|20|22|27|2C|3C|3E|40))[0-9A-F]{2}){1,64}(?:@|%(?:25)*40)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}/gi;

const SLASH = String.raw`(?:/|%(?:25)*2F)`;

/*
 * The only routes with a user id in the path: the admin user page
 * (`/admin/users/<id>`, `/en/admin/users/<id>`) and its API
 * (`/api/admin/users/<id>/…`). The locale prefix sits before `/admin`, so one
 * pattern covers both languages. Ids are better-auth's default, 32 letters and
 * digits, but any segment there is a user id, so the segment is matched
 * whatever its form.
 */
const USER_PATH = new RegExp(
  `(${SLASH}admin${SLASH}users${SLASH})(?:(?!%(?:25)*2F)[^/?#&\\s"'])+`,
  "gi",
);

/* `?userId=…`, `&user_id=…`, and better-auth's `/api/auth/admin/…?id=…`. */
const USER_QUERY_PARAM =
  /([?&](?:user[-_]?id|owner[-_]?id|actor[-_]?id)=)[^&\s#"']+/gi;
const AUTH_ID_PARAM =
  /(\/api\/auth\/[^?\s"']*\?(?:[^#\s"']*&)?id=)[^&\s#"']+/gi;

/*
 * The one job id built from a user id (account-deletion-queue.ts), which the
 * worker reports as the `jobId` tag. Other job ids carry project, run and
 * task ids and stay.
 */
const USER_JOB_ID = /(\baccount-delete-)[\w-]+/g;

/*
 * Drizzle wraps a failed query as `Failed query: <sql>\nparams: <values>`. The
 * values run to the end of the message; in a stack they end where the first
 * frame begins.
 */
const SQL_PARAMS = /(\bparams: )[\s\S]*?(?=\n\s+at |\n\s*$|$)/g;

/*
 * Postgres detail texts:
 *   Key (email)=(a@b.c) already exists.
 *   Key (user_id)=(x) is not present in table "users".
 *   Failing row contains (id, name, …).
 * The column list stays, the values go.
 */
const DETAIL_END = String.raw`\)(?=\s+(?:already exists|is not present|is still referenced|conflicts with)|\.?\s*(?:\n|$))`;
const KEY_DETAIL = new RegExp(
  String.raw`(Key \([^)]*\)=)\([\s\S]*?${DETAIL_END}`,
  "g",
);
const FAILING_ROW = new RegExp(
  String.raw`(Failing row contains )\([\s\S]*?${DETAIL_END}`,
  "g",
);
/* A value the patterns above could not delimit: the rest of the line goes. */
const UNDELIMITED =
  /(Key \([^)]*\)=|Failing row contains )\((?!\[REDACTED\]\)).*/g;

/*
 * Messages that quote the rejected value:
 *   invalid input syntax for type uuid: "…"
 *   invalid input value for enum role: "…"
 */
const QUOTED_INPUT =
  /(invalid input (?:syntax|value) for (?:type |enum )?[\w ."()]+?: )"(?:[^"]|"")*"/gi;

export function scrubAccountText(text: string): string {
  let result = text;
  if (result.includes("params: ")) {
    result = result.replace(SQL_PARAMS, `$1${VALUE_MARK}`);
  }
  if (result.includes("Key (")) {
    result = result.replace(KEY_DETAIL, `$1(${VALUE_MARK})`);
  }
  if (result.includes("Failing row contains")) {
    result = result.replace(FAILING_ROW, `$1(${VALUE_MARK})`);
  }
  if (result.includes("Key (") || result.includes("Failing row contains")) {
    result = result.replace(UNDELIMITED, `$1(${VALUE_MARK})`);
  }
  if (/invalid input/i.test(result)) {
    result = result.replace(QUOTED_INPUT, `$1"${VALUE_MARK}"`);
  }
  return result
    .replace(EMAIL, EMAIL_MARK)
    .replace(USER_PATH, `$1${USER_MARK}`)
    .replace(USER_QUERY_PARAM, `$1${USER_MARK}`)
    .replace(AUTH_ID_PARAM, `$1${USER_MARK}`)
    .replace(USER_JOB_ID, `$1${USER_MARK}`);
}

/*
 * Fields that hold account data by their name alone. `name` is not among
 * them: exception types, functions, modules and packages are called `name`
 * too, and they are what a diagnosis starts from.
 */
const ACCOUNT_KEY =
  /^(?:.*e[-_]?mail(?:[-_]?address)?|user[-_]?(?:id|name)|owner[-_]?id|actor[-_]?id|invited[-_]?by|display[-_]?name|full[-_]?name|first[-_]?name|last[-_]?name|given[-_]?name|family[-_]?name|ip[-_]?address)$/i;

/* Values bound to a query: the SQL text keeps its placeholders. */
const PARAMS_KEY = /^(?:params|parameters|bindings)$/i;

/*
 * Inside an object that stands for a person, `name` and `id` are theirs.
 * `user` at the top level of an event is dropped whole by `scrubEvent()`.
 */
const PERSON_KEY =
  /^(?:user|users|owner|actor|author|member|members|invitee|inviter|account|session|recipient|recipients)$/i;
const PERSON_FIELD = /^(?:name|id|image)$/i;
const EMAIL_KEY = /e[-_]?mail(?:[-_]?address)?$/i;

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * A deep copy with account data removed. No depth limit (stack frame
 * variables sit far down); each object is visited once, so cycles end.
 */
export function scrubAccountData(value: unknown): unknown {
  return walk(value, false, new Map());
}

function walk(
  value: unknown,
  inPerson: boolean,
  seen: Map<object, unknown>,
): unknown {
  if (typeof value === "string") return scrubAccountText(value);
  if (value === null || typeof value !== "object") return value;
  const done = seen.get(value);
  if (done) return done;

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    // A query string as pairs: [["email", "…"], ["userId", "…"]].
    if (
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string" &&
      (ACCOUNT_KEY.test(value[0]) || PARAMS_KEY.test(value[0]))
    ) {
      copy.push(value[0], markFor(value[0]));
      return copy;
    }
    for (const item of value) copy.push(walk(item, inPerson, seen));
    return copy;
  }

  if (!isPlainObject(value)) return value;

  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  // An object with an e-mail address in it stands for a person.
  const person =
    inPerson || Object.keys(value).some((key) => EMAIL_KEY.test(key));
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null && entry !== undefined && entry !== "") {
      if (ACCOUNT_KEY.test(key) || PARAMS_KEY.test(key)) {
        copy[key] = markFor(key);
        continue;
      }
      if (person && PERSON_FIELD.test(key)) {
        copy[key] = VALUE_MARK;
        continue;
      }
    }
    copy[key] = walk(entry, PERSON_KEY.test(key), seen);
  }
  return copy;
}

function markFor(key: string): string {
  if (/mail/i.test(key)) return EMAIL_MARK;
  if (/id$/i.test(key)) return USER_MARK;
  return VALUE_MARK;
}
