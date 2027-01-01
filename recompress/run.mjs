// Mode « convertir » : audios lourds (parole) en MP3 mono 48 kbit/s. Mode « opus » : tous les audios stockés en Opus mono
// (parole 24 kbit/s, Coran et invocations 32 kbit/s), environ 2,5 fois moins de données.
// Les anciens fichiers sont conservés jusqu'à la purge (mode « purger »).
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const URL_SB = "https://edzzikmtxeslhvowbnix.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkenppa210eGVzbGh2b3dibml4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNjE0MDIsImV4cCI6MjA5OTgzNzQwMn0.i5k6gzYSAaNQyp33LNo0pRCdH0cQuXkTiHx7DqFK6uQ";
const FN = `${URL_SB}/functions/v1/lumu-recompress`;
const sb = createClient(URL_SB, ANON, { auth: { persistSession: false } });

async function jeton() {
  const r = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=lumu-recompress`, { headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  if (!r.ok) throw new Error("jeton " + r.status);
  return (await r.json()).value;
}
async function appel(corps) {
  const r = await fetch(FN, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${await jeton()}`, apikey: ANON }, body: JSON.stringify(corps) });
  const t = await r.text();
  if (!r.ok) throw new Error(`fonction ${r.status} ${t.slice(0, 200)}`);
  return JSON.parse(t);
}

const fatal = e => { console.log("::error::" + String(e && (e.stack || e.message) || e).replace(/\n/g, " | ").slice(0, 500)); process.exit(1); };
process.on("uncaughtException", fatal);
process.on("unhandledRejection", e => { console.log("::error::" + String(e && e.message || e).replace(/\n/g, " ").slice(0, 400)); process.exit(1); });
const mode = fs.readFileSync("recompress/mode.txt", "utf8").trim();
if (mode.startsWith("purger")) {
  console.log("Purge :", await appel({ a: "purger" }));
  process.exit(0);
}

const SHARD = +(process.env.SHARD || 0), SHARDS = +(process.env.SHARDS || 1);
/* Mode « durees » : mesure la vraie durée des audios qui n'en ont pas (lecture de l'en-tête à distance, sans tout télécharger) */
if (mode.startsWith("durees")) {
  const { liste: l0 } = await appel({ a: "durees_liste" });
  const l = l0.filter(c => parseInt(c.id.replace(/-/g, "").slice(0, 8), 16) % SHARDS === SHARD);
  console.log(`${l.length} audios sans durée`);
  let n = 0, e = 0;
  for (const c of l) {
    const url = /^https?:/.test(c.fichier_path) ? c.fichier_path : "https://pub-219eba1ceb6541faa51ca288ea147baa.r2.dev/" + c.fichier_path.split("/").map(encodeURIComponent).join("/");
    try {
      const d = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", url], { timeout: 120000 }).toString());
      if (d > 0 && d <= 43200) { await appel({ a: "duree", id: c.id, duree: Math.round(d) }); n++; } else e++;
    } catch (x) { e++; }
  }
  console.log(`Terminé : ${n} durées, ${e} échecs`);
  process.exit(0);
}
/* Mode « opus » : tous les audios stockés passent en Opus mono (parole 24 kbit/s, Coran et invocations 32 kbit/s) */
/* Mode « coran24 » : récitations du Coran réencodées en Opus 24 kbit/s (profil « audio », adapté à la récitation) */
const C24 = mode.startsWith("coran24");
const OPUS = C24 || mode.startsWith("opus");
const { liste: tous } = await appel(C24 ? { a: "liste", mode: "coran24" } : OPUS ? { a: "liste", mode: "opus" } : { a: "liste", seuil: 56 });
const liste = tous.filter(c => parseInt(c.id.replace(/-/g, "").slice(0, 8), 16) % SHARDS === SHARD);
console.log(`${liste.length} audios à alléger`);
let ok = 0, ignores = 0, echecs = 0, gain = 0;
for (const [i, c] of liste.entries()) {
  try {
    const src = `https://pub-219eba1ceb6541faa51ca288ea147baa.r2.dev/${c.fichier_path.split("/").map(encodeURIComponent).join("/")}`;
    const r = await fetch(src);
    if (!r.ok) throw new Error("téléchargement " + r.status);
    fs.writeFileSync("in.bin", Buffer.from(await r.arrayBuffer()));
    const sortie = OPUS ? "out.opus" : "out.mp3";
    /* AMR (enregistreur vocal) et WAV : illisibles ou trop lourds dans l'application → toujours convertis, même sans gain de taille */
    const illisible = /amr|wav/i.test(c.mime || "") || /\.(amr|awb|wav)$/i.test(c.fichier_path);
    if (OPUS && /amr|awb/i.test((c.mime || "") + c.fichier_path)) c.debit = 16;
    if (OPUS) execFileSync("ffmpeg", ["-y", "-v", "error", "-i", "in.bin", "-vn", "-map_metadata", "-1", "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", (c.debit || 24) + "k", "-vbr", "on", "-application", C24 || (c.debit || 24) > 24 ? "audio" : "voip", sortie]);
    else execFileSync("ffmpeg", ["-y", "-v", "error", "-i", "in.bin", "-vn", "-map_metadata", "-1", "-ac", "1", "-ar", "32000", "-c:a", "libmp3lame", "-b:a", "48k", sortie]);
    const duree = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", sortie]).toString());
    const taille = fs.statSync(sortie).size;
    if (!(OPUS && illisible) && taille > c.taille_octets * (OPUS ? 0.8 : 0.7)) { ignores++; await appel({ a: "ignorer", id: c.id, passe: C24 ? "coran24" : OPUS ? "opus" : null }); console.log(`[${i + 1}/${liste.length}] ignoré (gain faible) ${c.id}`); continue; }
    if (!(duree > 1)) throw new Error("conversion vide");
    if (c.duration_seconds && Math.abs(duree - c.duration_seconds) > Math.max(3, c.duration_seconds * 0.02)) { ignores++; console.log(`[${i + 1}/${liste.length}] durée différente ${c.id}: ${duree} vs ${c.duration_seconds}`); continue; }
    const s = await appel({ a: "signer", id: c.id, ext: C24 ? "c24" : OPUS ? "opus" : "mp3" });
    const up = await sb.storage.from("yt-media").uploadToSignedUrl(s.path, s.token, fs.readFileSync(sortie), { contentType: OPUS ? "audio/ogg" : "audio/mpeg" });
    if (up.error) throw up.error;
    await appel({ a: "finaliser", id: c.id, path: s.path, taille, duree, passe: C24 ? "coran24" : OPUS ? "opus" : null });
    gain += c.taille_octets - taille; ok++;
    console.log(`[${i + 1}/${liste.length}] ok ${c.id} ${(c.taille_octets / 1048576).toFixed(1)} Mo -> ${(taille / 1048576).toFixed(1)} Mo`);
  } catch (e) {
    echecs++; if (echecs <= 5) console.log(`::error::ÉCHEC ${c.id}: ${String(e && e.message || e).replace(/\n/g, " ").slice(0, 300)}`);
    console.log(`[${i + 1}/${liste.length}] ÉCHEC ${c.id}: ${String(e && e.message || e)}`);
  }
}
console.log(`::notice::Terminé : ${ok} convertis, ${ignores} ignorés, ${echecs} échecs, gain ${(gain / 1048576).toFixed(0)} Mo`);
console.log(`Terminé : ${ok} convertis, ${ignores} ignorés, ${echecs} échecs, gain ${(gain / 1048576).toFixed(0)} Mo`);
