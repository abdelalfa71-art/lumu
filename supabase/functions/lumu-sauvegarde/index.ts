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
    /* Chaîne : un morceau après l'autre (le suivant est lancé à la fin de celui-ci), puis nettoyage des vieux jours */
    if (b.a === "chaine") {
      const plan = ((await sb.rpc("lumu_sauvegarde_plan")).data || []) as any[];
      const i = Number(b.i) || 0;
      if (i >= plan.length) { const n = await nettoyer(r, dossier, 7); return J({ ok: true, fini: true, ...n }); }
      const [table, offset, limit] = plan[i];
      let res: any;
      try { res = await morceau(r, dossier, table, offset, limit, b.jour); } catch (e) { res = { erreur: String((e as any)?.message || e) }; if ((Number(b.essai) || 0) < 2) { await suivant({ ...b, essai: (Number(b.essai) || 0) + 1 }, cle); return J({ reessai: true, ...res }); } }
      await suivant({ a: "chaine", i: i + 1, jour: b.jour }, cle);
      return J({ ok: true, i, total: plan.length, ...res });
    }
    if (b.a === "table") {
      return J({ ok: true, ...(await morceau(r, dossier, b.table, b.offset || 0, b.limit || 20000, b.jour)) });
    }
    if (b.a === "nettoyer") return J({ ok: true, ...(await nettoyer(r, dossier, Number(b.garder) || 7)) });
    return J({ erreur: "action" }, 400);
  } catch (e) { return J({ erreur: String((e as any)?.message || e) }, 500); }
});
function suivant(corps: any, _cle: string) {
  /* L'appel suivant est lancé par la base (pg_net) : il ne dépend pas de la fin de celui-ci */
  return sb.rpc("lumu_sauvegarde_suivant", { p_corps: corps });
}
async function morceau(r: any, dossier: string, table: string, offset: number, limit: number, jour: string) {
      const { data, error } = await sb.rpc("lumu_export_table", { p_table: table, p_offset: offset, p_limit: limit });
      if (error) throw error;
      const lignes = (data as any[]).length;
      const gz = await gzip(JSON.stringify({ table, offset, jour, lignes: data }));
      const fichier = `${table}-${String(offset).padStart(7, "0")}.json.gz`;
      const x = await r2(r, "PUT", `${dossier}/${jour}/${fichier}`, { body: gz, headers: { "content-type": "application/gzip" } });
      if (!x.ok) throw new Error("R2 " + x.status + " " + (await x.text()).slice(0, 200));
      await sb.from("lumu_sauvegardes").upsert({ jour, fichier, lignes, octets: gz.length, fait: new Date().toISOString() });
      return { fichier, lignes, octets: gz.length };
}
async function nettoyer(r: any, dossier: string, garder: number) {
      garder = Math.max(3, garder);
      const cles = await lister(r, dossier + "/");
      const jours = [...new Set(cles.map((k) => k.slice(dossier.length + 1).split("/")[0]))].sort();
      const vieux = jours.slice(0, Math.max(0, jours.length - garder));
      let n = 0;
      for (const k of cles) if (vieux.includes(k.slice(dossier.length + 1).split("/")[0])) { await r2(r, "DELETE", k); n++; }
      if (vieux.length) await sb.from("lumu_sauvegardes").delete().in("jour", vieux);
      return { jours, supprimes: n };
}
