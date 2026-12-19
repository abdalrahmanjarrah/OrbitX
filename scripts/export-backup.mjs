/**
 * Full data export backup (DevOps D2, team session 2026-12-08).
 *
 * Snapshots every core table through the REST API into one JSON file
 * under backups/ (gitignored). Run with a service-role key for a
 * complete dump (RLS bypass); with the anon key you only get rows the
 * caller's policies can see — the manifest records which key was used.
 *
 * Usage:
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/export-backup.mjs
 *   # or with the project .env holding VITE_SUPABASE_URL / anon key:
 *   node --env-file=.env scripts/export-backup.mjs
 */
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
const KEY = SERVICE_KEY || ANON_KEY;
const KEY_KIND = SERVICE_KEY ? "service_role" : "anon";

if (!SUPABASE_URL || !KEY) {
  console.error("Missing SUPABASE_URL / key env. See header comment for usage.");
  process.exit(1);
}

const TABLES = [
  "users",
  "profiles",
  "friends",
  "challenges",
  "rooms",
  "room_messages",
  "notifications",
  "fleets",
  "discussions",
  "discussion_replies",
  "schedules",
  "push_subscriptions",
  "chest_cycles",
  "referral_claims",
  "task_claims",
  "bounty_claims",
  "admins",
  "site_settings",
  "documents",
  // Exposed by PostgREST but missed by the original 19-table list.
  "admin_alerts",
  "admin_config",
  "advices",
  "app_updates",
  "errors",
  "exhibitions",
  "global_notifications",
  "suggestions",
  "support_tickets",
  "system",
  "xp_ledger",
];

const PAGE = 1000;

async function fetchTable(table) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*`, {
      headers: {
        apikey: KEY,
        Authorization: `Bearer ${KEY}`,
        Range: `${from}-${from + PAGE - 1}`,
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`${table}: HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(process.cwd(), "backups");
await mkdir(outDir, { recursive: true });
const outPath = join(outDir, `backup-${stamp}.json`);

const manifest = { takenAt: new Date().toISOString(), keyKind: KEY_KIND, tables: {}, errors: {} };
const stream = createWriteStream(outPath, { flags: "wx" });
const hash = createHash("sha256");
stream.write('{\n  "tables": {');
let first = true;
for (const table of TABLES) {
  let rows;
  try {
    rows = await fetchTable(table);
  } catch (e) {
    manifest.errors[table] = String(e.message || e).slice(0, 200);
    console.error(`${table}: FAILED — ${manifest.errors[table]}`);
    continue;
  }
  manifest.tables[table] = rows.length;
  const chunk = `${first ? "" : ","}\n    ${JSON.stringify(table)}: ${JSON.stringify(rows)}`;
  first = false;
  hash.update(chunk);
  stream.write(chunk);
  console.log(`${table}: ${rows.length} rows`);
}
const tail = `\n  },\n  "manifest": ${JSON.stringify(manifest)}\n}\n`;
hash.update(tail);
stream.write(tail);
stream.end();
await new Promise((resolve, reject) => stream.on("finish", resolve).on("error", reject));

manifest.sha256 = hash.digest("hex");
console.log(`key: ${KEY_KIND}`);
console.log(`wrote ${outPath}`);
console.log(`sha256 ${manifest.sha256}`);
if (Object.keys(manifest.errors).length > 0) {
  console.error(`INCOMPLETE: ${Object.keys(manifest.errors).length} table(s) failed — re-run with SUPABASE_SERVICE_ROLE_KEY for a full backup.`);
  process.exitCode = 2;
}
console.log("Restore: create a fresh Supabase project, apply supabase/schema from docs/team/BACKUP.md, then re-import tables in dependency order (users/profiles first).");
