/* Service Lumu sur Cloudflare : base D1 (DB), recherche D1 (RECH), médias R2 (MEDIA).
   Parle le même « langage » que Supabase (/rest/v1, /rest/v1/rpc) pour que l'application change le moins possible. */
import { lire, ecrire, err, tableOk, versSql, depuisSql, normaliser } from "./rest.js";
import SCHEMA from "./schema.json";
import { RPC } from "./rpc.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,HEAD,POST,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "apikey,authorization,content-type,prefer,range,x-client-info,accept-profile,content-profile,x-supabase-api-version,x-lumu-admin,x-lumu-cle",
  "access-control-expose-headers": "content-range,content-location",
  "access-control-max-age": "86400"
};
const avecCors = r => { const h = new Headers(r.headers); for (const k in CORS) h.set(k, CORS[k]); return new Response(r.body, { status: r.status, headers: h }); };

/* ---------- Règles de lecture (reprises de la base Supabase) ---------- */
const PUBLIC = new Set(["catalogue_cadeaux", "duas_arabe", "livres_islamiques", "lumu_config", "lumu_direct_questions", "lumu_directs", "lumu_halaqa_msg", "lumu_traductions", "lumu_traductions_pack", "manuels", "matieres", "niveaux",
  "yt_channels", "yt_comments", "yt_groupe_membres", "yt_groupe_posts", "yt_groupes", "yt_groupes_livres", "yt_groupes_livres_items", "yt_imams", "yt_live_streams", "yt_lives", "yt_playlist_items", "yt_playlists", "yt_sondages", "yt_synonymes", "yt_vues_externes", "lumu_imams_profils"]);
function regleLecture(t, uid) {
  if (PUBLIC.has(t)) return null;
  const now = new Date().toISOString();
  switch (t) {
    case "yt_contenus": return { sql: `status = 'published' AND (published_at IS NULL OR published_at <= ?)`, params: [now] };
    case "lumu_annonces": return { sql: `quand > ?`, params: [new Date(Date.now() - 864e5).toISOString()] };
    case "lumu_halaqa": return { sql: `cree > ?`, params: [new Date(Date.now() - 2 * 864e5).toISOString()] };
    case "lumu_parcours": return { sql: `actif = 1`, params: [] };
    case "yt_livres_ecrits": case "yt_parcours": return { sql: `statut = 'publie'`, params: [] };
    case "yt_statuts": return { sql: `expire_le > ?`, params: [now] };
    case "yt_questions": return uid ? { sql: `statut = 'repondue' OR user_id = ?`, params: [uid] } : { sql: `statut = 'repondue'`, params: [] };
    case "yt_chapitres": case "yt_passages": return null;
    default: break;
  }
  /* Tables personnelles : seulement ses propres lignes, et seulement connecté */
  const PERSO = { yt_abonnements: "user_id", yt_epingles: "user_id", yt_favoris: "user_id", yt_historique: "user_id", yt_likes: "user_id", yt_notifications: "user_id", yt_progression: "user_id", yt_streaks: "user_id", yt_coran_etat: "user_id", yt_users: "id", yt_subscriptions: "user_id", yt_sondage_votes: "user_id", yt_blocages: "bloqueur", enfants: "parent_id" };
  if (PERSO[t]) return uid ? { sql: `"${PERSO[t]}" = ?`, params: [uid] } : false;
  if (t === "yt_dm") return uid ? { sql: `de = ? OR vers = ?`, params: [uid, uid] } : false;
  return false;
}

async function sha256(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
async function estAdmin(req, env) { const k = req.headers.get("x-lumu-admin"); return !!k && (await sha256(k)) === env.ADMIN_HASH; }

/* ---------- Administration : remplir la base depuis Supabase (appelé par la base Supabase via pg_net) ---------- */
async function admin(req, env, chemin) {
  if (!(await estAdmin(req, env))) return err(401, "Clé d'administration invalide");
  const b = await req.json();
  if (chemin === "sql") {
    const db = b.db === "RECH" ? env.RECH : env.DB;
    if (b.params) return Response.json((await db.prepare(b.sql).bind(...b.params).all()).results);
    const r = await db.exec(b.sql); return Response.json({ ok: true, n: r.count });
  }
  if (chemin === "import") {
    const t = b.table; if (!tableOk(t)) return err(400, "table inconnue " + t);
    const rows = b.rows || []; if (!rows.length) return Response.json({ ok: true, n: 0 });
    const cols = Object.keys(SCHEMA[t].types).filter(c => rows.some(r => c in r));
    const sql = `INSERT OR REPLACE INTO "${t}" (${cols.map(c => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
    const st = env.DB.prepare(sql), lot = rows.map(r => st.bind(...cols.map(c => versSql(t, c, r[c] === undefined ? null : r[c]))));
    for (let i = 0; i < lot.length; i += 200) await env.DB.batch(lot.slice(i, i + 200));
    await env.DB.prepare(`INSERT OR REPLACE INTO _import(t, n, maj) VALUES (?, coalesce((SELECT n FROM _import WHERE t = ?), 0) + ?, ?)`).bind(t, t, rows.length, new Date().toISOString()).run();
    return Response.json({ ok: true, n: rows.length });
  }
  if (chemin === "transcriptions") {
    /* b.docs = [{ id, segs: [[debut, texte], …] }] : un document par audio, index plein texte sans copie du texte */
    let n = 0;
    for (const d of b.docs || []) {
      if (!d.id || !Array.isArray(d.segs)) continue;
      const texte = normaliser(d.segs.map(s => s[1]).join(" "));
      const ex = await env.RECH.prepare("SELECT rid FROM docs WHERE contenu_id = ?").bind(d.id).first();
      if (ex) { await env.RECH.batch([env.RECH.prepare("UPDATE docs SET segs = ? WHERE rid = ?").bind(JSON.stringify(d.segs), ex.rid), env.RECH.prepare("DELETE FROM fts WHERE rowid = ?").bind(ex.rid), env.RECH.prepare("INSERT INTO fts(rowid, texte) VALUES (?, ?)").bind(ex.rid, texte)]); }
      else { const r = await env.RECH.prepare("INSERT INTO docs(contenu_id, segs) VALUES (?, ?) RETURNING rid").bind(d.id, JSON.stringify(d.segs)).first(); await env.RECH.prepare("INSERT INTO fts(rowid, texte) VALUES (?, ?)").bind(r.rid, texte).run(); }
      n++;
    }
    return Response.json({ ok: true, n });
  }
  return err(404, "inconnu");
}

export default {
  async fetch(req, env, ctxW) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const u = new URL(req.url), p = u.pathname;
    try {
      if (p === "/sante") return avecCors(Response.json({ ok: true, d1: !!env.DB, recherche: !!env.RECH, r2: !!env.MEDIA, import: env.DB ? (await env.DB.prepare("SELECT t, n FROM _import ORDER BY t").all().catch(() => ({ results: [] }))).results : [] }));
      if (p.startsWith("/_admin/")) return avecCors(await admin(req, env, p.slice(8)));
      /* Comptes : de retour à l'étape 2. On répond « momentanément indisponible » pour que les téléphones gardent leur session. */
      if (p.startsWith("/auth/v1/")) return avecCors(new Response(JSON.stringify({ message: "Les comptes reviennent bientôt", error: "service_unavailable" }), { status: 503, headers: { "content-type": "application/json" } }));
      const uid = null; /* étape 2 : lire le jeton de connexion */
      const ctx = {
        uid,
        lecture: t => regleLecture(t, uid),
        ecriture: async () => null, ecritureFiltre: () => false
      };
      if (p.startsWith("/rest/v1/rpc/")) {
        const nom = p.slice(13), f = RPC[nom];
        if (!f) return avecCors(err(404, "Fonction pas encore disponible : " + nom, "PGRST202"));
        let args = {}; if (req.method === "POST") { try { args = await req.json(); } catch (e) {} } else u.searchParams.forEach((v, k) => args[k] = v);
        const r = await f(args || {}, env, ctx, ctxW);
        return avecCors(r instanceof Response ? r : Response.json(r === undefined ? null : r));
      }
      if (p.startsWith("/rest/v1/")) {
        const t = p.slice(9).split("/")[0];
        if (!tableOk(t)) return avecCors(err(404, "Table inconnue : " + t, "42P01"));
        if (req.method === "GET" || req.method === "HEAD") return avecCors(await lire(req, env, t, ctx));
        return avecCors(await ecrire(req, env, t, ctx));
      }
      if (p.startsWith("/storage/v1/object/public/")) {
        /* Anciennes adresses de fichiers Supabase → copie R2 */
        const cle = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/public\/[^/]+\//, ""));
        return Response.redirect((env.R2_PUBLIC || "https://pub-219eba1ceb6541faa51ca288ea147baa.r2.dev") + "/" + cle.split("/").map(encodeURIComponent).join("/"), 302);
      }
      return avecCors(new Response("Lumu API", { status: 200 }));
    } catch (e) {
      return avecCors(err(400, String(e && e.message || e), "PGRST100"));
    }
  }
};
