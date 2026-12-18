// Sauvegarde nocturne de la base Lumu vers Cloudflare R2 (un fichier .json.gz par morceau de table).
// Appelée par la base (lumu_sauvegarde_lancer, tâche planifiée) avec l'en-tête x-lumu-cle.
// Les fichiers vont dans un dossier au nom secret ; les tables de clés ne sont jamais sauvegardées ici.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { r2 } from "./r2.ts";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
async function conf() {
  const a = (await sb.from("r2_config").select("k,v").in("k", ["r2_access", "r2_secret", "r2_endpoint", "r2_bucket"])).data || [];
  const c: any = Object.fromEntries(a.map((x: any) => [x.k, x.v]));
  const d = (await sb.from("lumu_secrets").select("v").eq("k", "sauvegarde_dossier").maybeSingle()).data?.v;
  return { r: { access: c.r2_access, secret: c.r2_secret, endpoint: c.r2_endpoint, bucket: c.r2_bucket }, dossier: `sauvegardes/${d}` };
}
async function gzip(t: string) {
  const s = new Blob([t]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function lister(r: any, prefix: string) {
  const cles: string[] = []; let jeton = "";
  for (let i = 0; i < 50; i++) {
    const q: Record<string, string> = { "list-type": "2", prefix, "max-keys": "1000" }; if (jeton) q["continuation-token"] = jeton;
    const x = await r2(r, "GET", "", { query: q }); const t = await x.text();
    for (const m of t.matchAll(/<Key>([^<]+)<\/Key>/g)) cles.push(m[1].replace(/&amp;/g, "&"));
    const n = t.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/); if (!n) break; jeton = n[1];
  }
  return cles;
}
Deno.serve(async (req) => {
  try {
    const cle = req.headers.get("x-lumu-cle") || "";
    const t = (await sb.from("lumu_secrets").select("v").eq("k", "traduction_cle").maybeSingle()).data?.v;
    if (!t || cle !== t) return J({ erreur: "interdit" }, 403);
    const b = await req.json().catch(() => ({}));
    const { r, dossier } = await conf();
    if (b.a === "table") {
      const { data, error } = await sb.rpc("lumu_export_table", { p_table: b.table, p_offset: b.offset || 0, p_limit: b.limit || 20000 });
      if (error) throw error;
      const lignes = (data as any[]).length;
      const gz = await gzip(JSON.stringify({ table: b.table, offset: b.offset || 0, jour: b.jour, lignes: data }));
      const fichier = `${b.table}-${String(b.offset || 0).padStart(7, "0")}.json.gz`;
      const x = await r2(r, "PUT", `${dossier}/${b.jour}/${fichier}`, { body: gz, headers: { "content-type": "application/gzip" } });
      if (!x.ok) throw new Error("R2 " + x.status + " " + (await x.text()).slice(0, 200));
      await sb.from("lumu_sauvegardes").upsert({ jour: b.jour, fichier, lignes, octets: gz.length, fait: new Date().toISOString() });
      return J({ ok: true, fichier, lignes, octets: gz.length });
    }
    if (b.a === "nettoyer") {
      const garder = Math.max(3, Number(b.garder) || 7);
      const cles = await lister(r, dossier + "/");
      const jours = [...new Set(cles.map((k) => k.slice(dossier.length + 1).split("/")[0]))].sort();
      const vieux = jours.slice(0, Math.max(0, jours.length - garder));
      let n = 0;
      for (const k of cles) if (vieux.includes(k.slice(dossier.length + 1).split("/")[0])) { await r2(r, "DELETE", k); n++; }
      if (vieux.length) await sb.from("lumu_sauvegardes").delete().in("jour", vieux);
      return J({ ok: true, jours, supprimes: n });
    }
    return J({ erreur: "action" }, 400);
  } catch (e) { return J({ erreur: String((e as any)?.message || e) }, 500); }
});
