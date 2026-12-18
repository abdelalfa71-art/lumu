// Détection de la langue des audios : le robot GitHub (workflow langue.yml) écoute 3 passages de chaque audio sans langue
// et dépose ici le résultat. La langue n'est appliquée que si les 3 passages donnent la même langue avec certitude.
// Accès réservé à ce workflow (jeton OIDC GitHub vérifié).
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const DEPOT = "abdelalfa71-art/lumu";
const MEDIA_R2 = "https://pub-219eba1ceb6541faa51ca288ea147baa.r2.dev/";
const OK = ["fr", "ha", "ar", "en"];
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
Deno.serve(async (req) => {
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer /i, "");
    const { payload } = await jwtVerify(jwt, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "lumu-langue" });
    if (payload.repository !== DEPOT || payload.ref !== "refs/heads/main" || !String(payload.job_workflow_ref || "").startsWith(DEPOT + "/.github/workflows/langue.yml@")) return json({ erreur: "interdit" }, 403);
    const b = await req.json();
    if (b.a === "liste") {
      const faits = new Set(((await sb.from("lumu_langue_detection").select("contenu_id").limit(20000)).data || []).map((x: any) => x.contenu_id));
      const out: any[] = [];
      for (let o = 0; o < 20000; o += 1000) {
        const { data, error } = await sb.from("yt_contenus").select("id,fichier_path,duration_seconds,category").eq("status", "published").eq("type", "audio").is("langue_contenu", null).not("fichier_path", "is", null).order("id").range(o, o + 999);
        if (error) throw error;
        for (const c of data || []) if (c.category !== "Coran" && !faits.has(c.id)) out.push({ id: c.id, duree: c.duration_seconds, url: MEDIA_R2 + String(c.fichier_path).split("/").map(encodeURIComponent).join("/") });
        if (!data || data.length < 1000) break;
      }
      return json({ liste: out });
    }
    if (b.a === "enregistrer") {
      const p = Array.isArray(b.passages) ? b.passages.slice(0, 5) : [];
      const langs = p.map((x: any) => String(x?.l || ""));
      const sur = p.length >= 2 && langs.every((l: string) => l === langs[0]) && OK.includes(langs[0]) && p.every((x: any) => +x.p >= 0.8);
      const langue = sur ? langs[0] : null;
      await sb.from("lumu_langue_detection").upsert({ contenu_id: b.id, langue, probas: p, applique: !!langue, fait: new Date().toISOString() });
      if (langue) {
        await sb.from("yt_contenus").update({ langue_contenu: langue }).eq("id", b.id).is("langue_contenu", null);
        /* Audio pas en foulfouldé : il sera retranscrit avec Whisper, plus précis pour cette langue */
        await sb.from("lumu_transcriptions").update({ statut: "echec", essais: 0, moteur: "relance-langue" }).eq("contenu_id", b.id).eq("moteur", "mms-1b-ful");
      }
      return json({ ok: true, langue });
    }
    return json({ erreur: "action" }, 400);
  } catch (e) { return json({ erreur: String((e as Error).message || e) }, 401); }
});
