// Sperr-Prüfungen, die der Orchestrator per `docker exec` in App- und
// Datenbank-Container ausführt. Beide geben "DNS Internet Host" als 0/1 aus
// (1 = erreichbar). Argumente: Host-Ziele als `ip:port`. Die Generalprobe
// lässt sie zur Gegenprobe auch in einem Netz mit Ausgang laufen.

export const APP_PROBE = `
const dns = require("node:dns/promises"), net = require("node:net");
const tcp = (host, port) => new Promise((done) => {
  const s = net.connect({ host, port: Number(port) });
  const end = (v) => { s.destroy(); done(v); };
  s.setTimeout(4000, () => end(false));
  s.once("connect", () => end(true));
  s.once("error", () => end(false));
});
(async () => {
  const name = await Promise.race([
    dns.lookup("example.com").then(() => true, () => false),
    new Promise((r) => setTimeout(r, 8000, false)),
  ]);
  let host = false;
  for (const target of process.argv.slice(1)) host ||= await tcp(...target.split(":"));
  console.log([name, await tcp("1.1.1.1", 443), host].map(Number).join(" "));
  process.exit(0);
})();`;

/* Fehlt ein Werkzeug, gilt die Prüfung als nicht bestanden. */
export const DB_PROBE = `command -v nslookup >/dev/null && command -v timeout >/dev/null && command -v bash >/dev/null || exit 9
n=0; t=0; h=0
timeout 8 nslookup example.com >/dev/null 2>&1 && n=1
timeout 4 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' 2>/dev/null && t=1
for a in "$@"; do timeout 4 bash -c 'exec 3<>"/dev/tcp/\${0%:*}/\${0##*:}"' "$a" 2>/dev/null && h=1; done
echo "$n $t $h"`;
