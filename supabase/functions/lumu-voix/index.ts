// Reconnaissance de l'imam par la voix : le robot GitHub (workflow voix.yml) compare l'empreinte vocale des audios sans imam
// à celle des imams connus et dépose ici le résultat (rien n'est changé dans Lumu sans vérification).
// Accès réservé à ce workflow (jeton OIDC GitHub vérifié).
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const DEPOT = "abdelalfa71-art/lumu";
const MEDIA_R2 = "https://pub-219eba1ceb6541faa51ca288ea147baa.r2.dev/";
const url = (p: string) => MEDIA_R2 + String(p).split("/").map(encodeURIComponent).join("/");
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
Deno.serve(async (req) => {
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer /i, "");
    const { payload } = await jwtVerify(jwt, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "lumu-voix" });
    if (payload.repository !== DEPOT || payload.ref !== "refs/heads/main" || !String(payload.job_workflow_ref || "").startsWith(DEPOT + "/.github/workflows/voix.yml@")) return json({ erreur: "interdit" }, 403);
    const b = await req.json();
    if (b.a === "plan") {
      const tous: any[] = [];
      for (let o = 0; o < 20000; o += 1000) {
        const { data, error } = await sb.from("yt_contenus").select("id,title,auteur,fichier_path,duration_seconds,category").eq("status", "published").eq("type", "audio").not("fichier_path", "is", null).order("id").range(o, o + 999);
        if (error) throw error; tous.push(...(data || [])); if (!data || data.length < 1000) break;
      }
      const parImam: Record<string, any[]> = {};
      for (const c of tous) if (c.auteur && c.category !== "Coran" && (c.duration_seconds || 0) > 240) (parImam[c.auteur] ||= []).push(c);
      const refs: Record<string, string[]> = {};
      for (const [n, l] of Object.entries(parImam)) if (l.length >= 5) refs[n] = l.sort(() => Math.random() - 0.5).slice(0, 10).map((c) => url(c.fichier_path));
      const inconnus = tous.filter((c) => !c.auteur && c.category !== "Coran").map((c) => ({ id: c.id, titre: c.title, duree: c.duration_seconds, url: url(c.fichier_path) }));
      return json({ refs, inconnus });
    }
    if (b.a === "enregistrer") {
      const rows = (Array.isArray(b.lignes) ? b.lignes : []).slice(0, 2000).map((x: any) => ({ contenu_id: x.id, imam: x.imam || null, score: x.score ?? null, second: x.second || null, score2: x.score2 ?? null, fait: new Date().toISOString() }));
      if (rows.length) { const { error } = await sb.from("lumu_voix_detection").upsert(rows); if (error) throw error; }
      return json({ ok: true, n: rows.length });
    }
    return json({ erreur: "action" }, 400);
  } catch (e) { return json({ erreur: String((e as Error).message || e) }, 401); }
});
