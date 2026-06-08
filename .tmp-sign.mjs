import { readFileSync } from "node:fs";
import { createHMAC } from "./node_modules/.pnpm/@better-auth+utils@0.4.0/node_modules/@better-auth/utils/dist/hmac.mjs";

const env = readFileSync(new URL("./.env", import.meta.url), "utf8");
const m = env.match(/^BETTER_AUTH_SECRET=(.*)$/m);
let secret = m[1].trim();
// strip optional surrounding quotes
if (
  (secret.startsWith('"') && secret.endsWith('"')) ||
  (secret.startsWith("'") && secret.endsWith("'"))
) {
  secret = secret.slice(1, -1);
}
const token = process.argv[2];
const sig = await createHMAC("SHA-256", "base64urlnopad").sign(secret, token);
process.stdout.write(`${token}.${sig}`);
