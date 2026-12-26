/* Fonctions serveur (RPC) de Lumu, réécrites pour D1. */
import { depuisSql, normaliser } from "./rest.js";

const now = () => new Date().toISOString();
const PUBLIE = `status = 'published' AND (published_at IS NULL OR published_at <= ?)`;
const VIDES = new Set("comment faire fait fais bien le la les l de du des d un une et ou en au aux a pour par sur avec sans dans que qui quoi quel quelle quels quelles est sont ce cette ces sa son ses mon ma mes je tu il on nous vous pourquoi quand combien how to the what is of and do ko e ne wa no".split(" "));
const mots = q => [...new Set(normaliser(q).split(/[^a-z0-9\u0600-\u06ff]+/).filter(m => m.length >= 2))];

async function synonymes(env, toks) {
  if (!toks.length) return new Map();
  const r = await env.DB.prepare(`SELECT s1.terme t1, s2.terme t2 FROM yt_synonymes s1 JOIN yt_synonymes s2 ON s2.groupe = s1.groupe WHERE lower(s1.terme) IN (${toks.map(() => "?").join(",")})`).bind(...toks).all();
  const m = new Map(); for (const x of r.results) { const k = normaliser(x.t1); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(normaliser(x.t2)); }
  return m;
}
const ftsMot = m => '"' + m.replace(/"/g, "") + '"' + (m.length >= 4 ? "*" : "");

/* Recherche dans le texte des audios : renvoie le passage où le mot apparaît */
async function chercherTexte(env, q, limite, parGroupes) {
  const toks0 = mots(q), toks = toks0.filter(m => !VIDES.has(m)).length ? toks0.filter(m => !VIDES.has(m)) : toks0;
  if (!toks.length || !env.RECH) return [];
  const syn = parGroupes ? await synonymes(env, toks) : new Map();
  const groupes = toks.map(t => [t, ...(syn.get(t) || [])].filter(x => x.length >= 2));
  const expr = groupes.map(g => "(" + g.map(ftsMot).join(" OR ") + ")").join(parGroupes ? " OR " : " AND ");
  let r;
  try { r = await env.RECH.prepare(`SELECT d.contenu_id, d.segs, bm25(fts) sc FROM fts JOIN docs d ON d.rid = fts.rowid WHERE fts MATCH ? ORDER BY sc LIMIT ?`).bind(expr, Math.min(200, limite * 4)).all(); }
  catch (e) { return []; }
  const ids = r.results.map(x => x.contenu_id); if (!ids.length) return [];
  const cs = await env.DB.prepare(`SELECT id, title, auteur, published_at FROM yt_contenus WHERE id IN (${ids.map(() => "?").join(",")}) AND ${PUBLIE}`).bind(...ids, now()).all();
  const info = new Map(cs.results.map(c => [c.id, c]));
  const out = [];
  for (const x of r.results) {
    const c = info.get(x.contenu_id); if (!c) continue;
    let segs = []; try { segs = JSON.parse(x.segs); } catch (e) {}
    const touche = groupes.map(g => g.filter(Boolean));
    let best = null, bestN = 0;
    for (const s of segs) { const tx = normaliser(s[1]); const n = touche.filter(g => g.some(m => tx.includes(m))).length; if (n > bestN) { bestN = n; best = s; if (n === touche.length) break; } }
    const nb = touche.filter(g => g.some(m => normaliser(c.title).includes(m))).length;
    const score = -x.sc + (bestN === touche.length ? 3 : bestN) + nb * 2;
    out.push({ contenu_id: c.id, title: c.title, auteur: c.auteur, debut: best ? +best[0] : 0, extrait: best ? String(best[1]).slice(0, 300) : "", score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limite);
}

export const RPC = {
  async lumu_imams_liste({ p_langues }, env) {
    const l = Array.isArray(p_langues) ? p_langues.filter(x => /^[a-z]{2,3}$/.test(x)) : [];
    const fl = l.length ? ` AND coalesce(c.langue_contenu, 'ff') IN (${l.map(() => "?").join(",")})` : "";
    const r = await env.DB.prepare(`
      WITH g AS (SELECT c.auteur, sum(c.type = 'audio') au, sum(c.type IN ('video','reel')) vi, max(c.published_at) der
        FROM yt_contenus c WHERE c.status = 'published' AND c.auteur IS NOT NULL AND c.auteur <> '' AND coalesce(c.category, '') <> 'Coran'${fl}
        GROUP BY c.auteur HAVING count(*) >= 3)
      SELECT g.auteur nom, g.au audios, g.vi videos,
        coalesce((SELECT photo_url FROM yt_imams i WHERE i.nom = g.auteur AND photo_url IS NOT NULL),
          (SELECT CASE WHEN v.cover_path IS NOT NULL THEN v.cover_path ELSE 'yt:' || v.embed_id END FROM yt_contenus v
            WHERE v.auteur = g.auteur AND v.status = 'published' AND v.type IN ('video','reel') AND (v.cover_path IS NOT NULL OR (v.embed_source = 'youtube' AND length(v.embed_id) = 11))
            ORDER BY coalesce(v.views_count, 0) DESC, v.published_at DESC LIMIT 1)) photo_url,
        g.der dernier
      FROM g ORDER BY g.au + g.vi DESC`).bind(...l).all();
    return r.results;
  },
  async yt_vue({ p_id }, env) {
    if (!p_id) return null;
    const r = await env.DB.prepare(`UPDATE yt_contenus SET views_count = coalesce(views_count, 0) + 1 WHERE id = ? AND status = 'published' RETURNING id`).bind(p_id).first();
    if (r) await env.DB.prepare(`INSERT INTO yt_vues_log(contenu_id, genre, vu_le) VALUES (?, 'vue', ?)`).bind(p_id, now()).run().catch(() => {});
    return null;
  },
  async yt_temps_vu({ p_id, p_sec }, env) {
    const s = Math.min(Math.max(+p_sec || 0, 1), 7200); if (!p_id || !(+p_sec >= 1)) return null;
    await env.DB.prepare(`INSERT INTO yt_vues_log(contenu_id, secondes, genre, vu_le) SELECT id, ?, 'temps', ? FROM yt_contenus WHERE id = ? AND status = 'published'`).bind(s, now(), p_id).run().catch(() => {});
    return null;
  },
  async yt_vue_externe({ p_id }, env) {
    if (!p_id) return null;
    await env.DB.prepare(`INSERT INTO yt_vues_externes(id, vues, updated_at) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET vues = vues + 1, updated_at = excluded.updated_at`).bind(String(p_id).slice(0, 64), now()).run().catch(() => {});
    return null;
  },
  async yt_qualite({ p_id, p_q }, env) {
    const o = ["tiny", "small", "medium", "large", "hd720", "hd1080", "hd1440", "hd2160", "highres"], n = o.indexOf(p_q);
    if (n < 0 || !p_id) return null;
    const c = await env.DB.prepare(`SELECT qualite_max q FROM yt_contenus WHERE id = ?`).bind(p_id).first();
    if (c && n > o.indexOf(c.q)) await env.DB.prepare(`UPDATE yt_contenus SET qualite_max = ? WHERE id = ?`).bind(p_q, p_id).run();
    return null;
  },
  async yt_suggestions({ p_q }, env) {
    const q = normaliser(p_q).trim(); if (q.length < 2) return [];
    const r = await env.DB.prepare(`SELECT s FROM (SELECT title s FROM yt_contenus WHERE status = 'published' UNION SELECT terme FROM yt_synonymes) WHERE lower(s) LIKE ? OR lower(s) LIKE ? ORDER BY length(s), s LIMIT 8`).bind(q + "%", "% " + q + "%").all();
    return r.results.map(x => x.s);
  },
  async yt_rechercher({ p_q, p_type, p_langue, p_categorie, p_min, p_max, p_limit, p_offset }, env) {
    const toks0 = mots(p_q), toks = toks0.filter(m => !VIDES.has(m)).length ? toks0.filter(m => !VIDES.has(m)) : toks0;
    if (!toks.length) return [];
    const syn = await synonymes(env, toks);
    const groupes = toks.map(t => [t, ...(syn.get(t) || [])]);
    const champ = `lower(coalesce(title,'') || ' ' || coalesce(auteur,'') || ' ' || coalesce(description,'') || ' ' || coalesce(category,'') || ' ' || coalesce(mots_cles,''))`;
    const conds = [], params = [];
    for (const g of groupes) { conds.push("(" + g.map(() => `${champ} LIKE ?`).join(" OR ") + ")"); g.forEach(m => params.push("%" + m + "%")); }
    const f = [PUBLIE]; const fp = [now()];
    if (p_type) { f.push("type = ?"); fp.push(p_type); }
    if (p_langue) { f.push("coalesce(langue_contenu,'ff') = ?"); fp.push(p_langue); }
    if (p_categorie) { f.push("category = ?"); fp.push(p_categorie); }
    if (p_min) { f.push("duration_seconds >= ?"); fp.push(+p_min); }
    if (p_max) { f.push("duration_seconds <= ?"); fp.push(+p_max); }
    const score = groupes.map(g => "(" + g.map(() => `(lower(title) LIKE ?)`).join(" OR ") + ")*3").join(" + ");
    const sp = []; groupes.forEach(g => g.forEach(m => sp.push("%" + m + "%")));
    const lim = Math.min(+p_limit || 40, 100), off = Math.max(+p_offset || 0, 0);
    const r = await env.DB.prepare(`SELECT id, (${score}) + (${conds.join(" + ")}) + min(coalesce(views_count,0), 5000) / 2500.0 score FROM yt_contenus WHERE ${f.join(" AND ")} AND (${conds.join(" OR ")}) ORDER BY score DESC LIMIT ? OFFSET ?`)
      .bind(...sp, ...params, ...fp, ...params, lim, off).all().catch(async () => env.DB.prepare(`SELECT id, 1 score FROM yt_contenus WHERE ${f.join(" AND ")} AND (${conds.join(" OR ")}) LIMIT ? OFFSET ?`).bind(...fp, ...params, lim, off).all());
    let res = r.results.map(x => ({ id: x.id, score: x.score, chapitre_t: null, chapitre_titre: null }));
    if (res.length < lim && !off) {
      const t = await chercherTexte(env, p_q, lim - res.length, false); const deja = new Set(res.map(x => x.id));
      for (const x of t) if (!deja.has(x.contenu_id)) res.push({ id: x.contenu_id, score: 0.5, chapitre_t: Math.floor(x.debut), chapitre_titre: x.extrait.slice(0, 80) });
    }
    return res;
  },
  async lumu_recherche_audios({ p_q, p_limite }, env) {
    if (normaliser(p_q).trim().length < 3) return [];
    return (await chercherTexte(env, p_q, Math.min(Math.max(+p_limite || 30, 1), 60), false)).map(({ score, ...x }) => x);
  },
  async lumu_recherche_question({ p_q, p_limite }, env) {
    return chercherTexte(env, p_q, Math.min(Math.max(+p_limite || 30, 1), 60), true);
  },
  async lumu_transcription({ p_id }, env) {
    if (!env.RECH || !p_id) return null;
    const c = await env.DB.prepare(`SELECT 1 FROM yt_contenus WHERE id = ? AND status = 'published'`).bind(p_id).first(); if (!c) return null;
    const r = await env.RECH.prepare(`SELECT segs FROM docs WHERE contenu_id = ?`).bind(p_id).first();
    try { return r ? JSON.parse(r.segs) : null; } catch (e) { return null; }
  },
  async lumu_stats_imam({ p_nom }, env) {
    const d = new Date(Date.now() - 30 * 864e5).toISOString();
    const v = await env.DB.prepare(`SELECT l.contenu_id, l.genre, l.secondes, c.title FROM yt_vues_log l JOIN yt_contenus c ON c.id = l.contenu_id WHERE c.status = 'published' AND lower(c.auteur) = lower(?) AND l.vu_le > ?`).bind(p_nom || "", d).all();
    const ids = new Set(), sec = new Map(); let tot = 0;
    for (const x of v.results) { ids.add(x.contenu_id); if (x.genre === "temps") { tot += x.secondes || 0; } const k = x.contenu_id; sec.set(k, { id: k, title: x.title, s: (sec.get(k) || { s: 0 }).s + (x.secondes || 0) }); }
    const top = [...sec.values()].sort((a, b) => b.s - a.s).slice(0, 5).map(x => ({ id: x.id, title: x.title, minutes: Math.round(x.s / 60) }));
    return { audios_30j: ids.size, heures_30j: Math.round(tot / 360) / 10, top };
  },
  async yt_commentaires({ p_contenu, p_limit, p_offset }, env) {
    const r = await env.DB.prepare(`SELECT c.id, c.parent_id, c.user_id, coalesce(nullif(u.full_name, ''), 'Utilisateur') auteur, c.content, c.created_at,
        EXISTS (SELECT 1 FROM yt_channels ch WHERE ch.creator_id = c.user_id AND ch.id = ct.channel_id) est_createur
      FROM yt_comments c JOIN yt_contenus ct ON ct.id = c.contenu_id AND ct.status = 'published' LEFT JOIN yt_users u ON u.id = c.user_id
      WHERE c.contenu_id = ? ORDER BY c.created_at ASC LIMIT ? OFFSET ?`).bind(p_contenu, Math.min(+p_limit || 50, 200), Math.max(+p_offset || 0, 0)).all();
    return r.results.map(x => ({ ...x, est_createur: !!x.est_createur }));
  },
  async yt_rechercher_questions({ p_q, p_limit }, env) {
    const toks = mots(p_q); if (!toks.length) return [];
    const r = await env.DB.prepare(`SELECT id, (${toks.map(() => `(lower(coalesce(question,'') || ' ' || coalesce(reponse_texte,'')) LIKE ?)`).join(" + ")}) * 1.0 / ${toks.length} score FROM yt_questions WHERE statut = 'repondue' AND (${toks.map(() => `lower(coalesce(question,'') || ' ' || coalesce(reponse_texte,'')) LIKE ?`).join(" OR ")}) ORDER BY score DESC LIMIT ?`)
      .bind(...toks.map(t => "%" + t + "%"), ...toks.map(t => "%" + t + "%"), Math.min(+p_limit || 20, 50)).all();
    return r.results;
  },
  async yt_recommandations({ p_limit, p_exclude, p_embed, p_types }, env) {
    const ex = new Set(Array.isArray(p_exclude) ? p_exclude : []), ty = Array.isArray(p_types) && p_types.length ? p_types : null;
    const f = [PUBLIE], params = [now()];
    if (ty) { f.push(`type IN (${ty.map(() => "?").join(",")})`); params.push(...ty); }
    if (!p_embed) f.push(`embed_id IS NULL`);
    const r = await env.DB.prepare(`SELECT id, views_count v, likes_count l, coalesce(published_at, created_at) d FROM yt_contenus WHERE ${f.join(" AND ")} ORDER BY coalesce(views_count,0) DESC, d DESC LIMIT 1500`).bind(...params).all();
    const t = Date.now();
    return r.results.filter(x => !ex.has(x.id)).map(x => ({ id: x.id, score: Math.log(1 + (x.v || 0)) + 0.8 * Math.log(1 + (x.l || 0)) + 2 * Math.exp(-(t - Date.parse(x.d || 0)) / 864e5 / 14) + Math.random() }))
      .sort((a, b) => b.score - a.score).slice(0, Math.min(+p_limit || 30, 100));
  },
  async lumu_imam_dons({ p_nom }, env) {
    const r = await env.DB.prepare(`SELECT numeros FROM lumu_imams_profils WHERE lower(nom) = lower(trim(?))`).bind(p_nom || "").first().catch(() => null);
    try { return r ? JSON.parse(r.numeros) : []; } catch (e) { return []; }
  },
  async yt_sondage_resultats({ ids }, env) {
    const l = Array.isArray(ids) ? ids : String(ids || "").replace(/[{}]/g, "").split(",").filter(Boolean); if (!l.length) return [];
    const r = await env.DB.prepare(`SELECT sondage_id, choix, count(*) n, 0 moi FROM yt_sondage_votes WHERE sondage_id IN (${l.map(() => "?").join(",")}) GROUP BY 1, 2`).bind(...l).all();
    return r.results.map(x => ({ ...x, moi: false }));
  },
  /* Sans compte pour l'instant : réponses neutres */
  async lumu_appareil_signaler() { return null; },
  async lumu_erreur_signaler() { return null; },
  async yt_progression() { return null; },
  async yt_assurer_profil() { return null; },
  async lumu_mon_numero() { return null; },
  async push_reglages_lire() { return null; },
  async yt_mes_conversations() { return []; },
  async yt_demandes_en_attente() { return []; }
};
