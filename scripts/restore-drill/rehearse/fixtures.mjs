// Erfundene Daten für die Generalprobe. Alles hier ist ausgedacht:
// example.invalid, "Probe"-Namen, Zufallsschlüssel je Lauf.

import { createCipheriv, randomBytes } from "node:crypto";

import { hashPassword } from "better-auth/crypto";

const encrypt = (plain, keyHex) => {
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
  const data = cipher.update(plain, "utf8", "hex") + cipher.final("hex");
  return `${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${data}`;
};

/**
 * Füllt eine frisch migrierte Datenbank. Gibt die Rohdaten-Dateien zurück und
 * die Texte, die in keiner Ausgabe des Tests stehen dürfen.
 */
export async function seed(sql, { gscKey, keywords = 120, days = 180 }) {
  const forbidden = [];
  const note = (value) => {
    forbidden.push(value);
    return value;
  };
  const password = await hashPassword("erfundenes-Passwort-der-Probe");
  const users = ["anna", "bodo", "cora"].map((name) => ({
    id: `probe-${name}`,
    name: note(`Erfunden ${name}`),
    email: note(`${name}@example.invalid`),
  }));
  for (const user of users) {
    await sql`insert into "user" (id, name, email, email_verified)
              values (${user.id}, ${user.name}, ${user.email}, true)`;
    await sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
              values (${`acc-${user.id}`}, ${user.id}, 'credential', ${user.id}, ${password}, now(), now())`;
  }
  const [anna, bodo, cora] = users;
  const [team] = await sql`
    insert into teams (cuid, name, user_id)
    values ('probeteam000000000000001', ${note("Erfundenes Team")}, ${bodo.id})
    returning id`;
  await sql`insert into team_members (cuid, team_id, user_id, role)
            values ('probetm00000000000000001', ${team.id}, ${anna.id}, 'viewer')`;
  /* anna: eigenes, eingeladenes und Team-Projekt; das vierte nicht. */
  const owners = [anna, cora, bodo, cora];
  const projects = [];
  for (const [index, owner] of owners.entries()) {
    const [project] = await sql`
      insert into projects (cuid, user_id, team_id, name, root_url)
      values (${`probeprojekt00000000000${index}`}, ${owner.id},
              ${index === 2 ? team.id : null},
              ${note(`Probeprojekt ${index}`)},
              ${note(`https://seite${index}.example.invalid`)})
      returning id`;
    projects.push(project.id);
  }
  await sql`insert into project_members (cuid, project_id, user_id, role)
            values ('probepm00000000000000001', ${projects[1]}, ${anna.id}, 'editor')`;

  const rawFiles = new Map();
  const today = new Date();
  for (let k = 0; k < keywords; k += 1) {
    const keyword = note(`erfundener suchbegriff ${k}`);
    const [unit] = await sql`
      insert into serp_keywords (cuid, keyword, normalized_keyword, location_code, language_code)
      values (${`probekw${String(k).padStart(17, "0")}`}, ${keyword}, ${keyword}, 2276, 'de')
      returning id`;
    await sql`
      insert into tracked_keywords (cuid, project_id, serp_keyword_id, keyword, normalized_keyword)
      values (${`probetk${String(k).padStart(17, "0")}`}, ${projects[k % 4]},
              ${unit.id}, ${keyword}, ${keyword})`;
    const rows = [];
    for (let d = 1; d <= days; d += 1) {
      const date = new Date(today - d * 86_400_000).toISOString().slice(0, 10);
      /* Jeder 20. Tag hat eine Rohdatei. */
      const key = d % 20 === 1 ? `${unit.id}/${date}/probe-task.json` : null;
      if (key) rawFiles.set(key, JSON.stringify({ probe: true, k, date }));
      rows.push({
        serp_keyword_id: unit.id,
        date,
        items: sql.json(
          Array.from({ length: 10 }, (_, i) => ({
            rank: i + 1,
            url: `https://seite${(i + k) % 9}.example.invalid/${i}`,
            domain: `seite${(i + k) % 9}.example.invalid`,
            title: "Erfundener Titel",
          })),
        ),
        result_count: 10,
        raw_storage_key: key,
        fetched_at: new Date(today - d * 86_400_000),
      });
    }
    await sql`insert into serp_rankings ${sql(rows)}`;
  }

  const token = (kind) => encrypt(note(`ERFUNDENES-TOKEN-${kind}`), gscKey);
  await sql`insert into gsc_connections (cuid, user_id, google_account_email, access_token_encrypted, refresh_token_encrypted, scopes, expires_at)
            values ('probegsc0000000000000001', ${anna.id}, ${anna.email}, ${token("gsc-a")}, ${token("gsc-r")}, ${["probe"]}, now())`;
  await sql`insert into ga_connections (cuid, user_id, google_account_email, access_token_encrypted, refresh_token_encrypted, scopes, expires_at)
            values ('probega00000000000000001', ${anna.id}, ${anna.email}, ${token("ga-a")}, ${token("ga-r")}, ${["probe"]}, now())`;
  await sql`insert into analytics_token_connections (cuid, user_id, provider, label, token_encrypted)
            values ('probean00000000000000001', ${bodo.id}, 'umami', 'Probe', ${token("analytics")})`;
  await sql`insert into bing_connections (cuid, user_id, account_email, access_token_encrypted, refresh_token_encrypted, scopes, expires_at)
            values ('probebing000000000000001', ${cora.id}, ${cora.email}, ${token("bing-a")}, ${token("bing-r")}, ${["probe"]}, now())`;
  return { rawFiles, forbidden };
}
