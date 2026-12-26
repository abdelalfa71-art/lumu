/* Petit traducteur « PostgREST → SQLite (D1) » : l'application garde ses requêtes supabase-js,
   seul l'adresse du serveur change. Couvre ce que Lumu utilise : select avec tables liées,
   filtres (eq, neq, gt, gte, lt, lte, like, ilike, in, is, cs, not.*), or=(…), order, limit/offset/Range,
   Prefer: count=exact, objet unique (Accept: vnd.pgrst.object), insert/update/delete/upsert. */
import SCHEMA from "./schema.json";
import FK from "./fk.json";

export const err = (status, message, code) => new Response(JSON.stringify({ message, code: code || String(status), details: null, hint: null }), { status, headers: { "content-type": "application/json" } });
const qi = s => '"' + String(s).replace(/"/g, '""') + '"';
export const tableOk = t => Object.prototype.hasOwnProperty.call(SCHEMA, t);
const colOk = (t, c) => SCHEMA[t] && Object.prototype.hasOwnProperty.call(SCHEMA[t].types, c);
const BOOL = new Set(["bool"]), JSONT = new Set(["json", "jsonb"]);
const estTableau = u => u && u.startsWith("_");

/* --- conversion des valeurs --- */
export function versSql(t, c, v) {
  const u = SCHEMA[t] && SCHEMA[t].types[c];
  if (v === null || v === undefined) return null;
  if (BOOL.has(u)) return v === true || v === "true" || v === 1 || v === "1" ? 1 : 0;
  if (JSONT.has(u) || estTableau(u)) return typeof v === "string" && !estTableau(u) && u !== "jsonb" && u !== "json" ? v : JSON.stringify(v);
  if (typeof v === "object") return JSON.stringify(v);
  return v;
}
export function depuisSql(t, row) {
  const ty = SCHEMA[t] ? SCHEMA[t].types : {};
  for (const k in row) {
    const u = ty[k], v = row[k];
    if (v === null || u === undefined) continue;
    if (BOOL.has(u)) row[k] = v === 1 || v === "1" || v === true;
    else if ((JSONT.has(u) || estTableau(u)) && typeof v === "string") { try { row[k] = JSON.parse(v); } catch (e) {} }
    else if ((u === "int8" || u === "int4" || u === "int2") && typeof v === "string" && /^-?\d+$/.test(v)) row[k] = +v;
  }
  return row;
}
const filtreValeur = (t, c, v) => {
  const u = SCHEMA[t] && SCHEMA[t].types[c];
  if (BOOL.has(u)) return v === "true" ? 1 : v === "false" ? 0 : v;
  if ((u === "int2" || u === "int4" || u === "int8" || u === "float4" || u === "float8" || u === "numeric") && /^-?\d+(\.\d+)?$/.test(v)) return +v;
  return v;
};

/* --- découpe « a,b(c,d),e » en respectant les parenthèses et guillemets --- */
function decouper(s) {
  const out = []; let p = 0, cur = "", q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (!q && ch === "(") p++;
    if (!q && ch === ")") p--;
    if (!q && ch === "," && p === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}

/* --- une condition « col.op.valeur » (dans or=) ou (col, "op.valeur") (paramètre) --- */
function condition(t, col, expr, params) {
  if (!colOk(t, col)) throw new Error("colonne inconnue : " + col);
  let neg = false;
  if (expr.startsWith("not.")) { neg = true; expr = expr.slice(4); }
  const i = expr.indexOf("."), op = i < 0 ? expr : expr.slice(0, i), val = i < 0 ? "" : expr.slice(i + 1);
  const c = qi(col); let sql;
  switch (op) {
    case "eq": sql = `${c} = ?`; params.push(filtreValeur(t, col, val)); break;
    case "neq": sql = `${c} <> ?`; params.push(filtreValeur(t, col, val)); break;
    case "gt": sql = `${c} > ?`; params.push(filtreValeur(t, col, val)); break;
    case "gte": sql = `${c} >= ?`; params.push(filtreValeur(t, col, val)); break;
    case "lt": sql = `${c} < ?`; params.push(filtreValeur(t, col, val)); break;
    case "lte": sql = `${c} <= ?`; params.push(filtreValeur(t, col, val)); break;
    case "like": sql = `${c} LIKE ? ESCAPE '\\'`; params.push(val.replace(/\*/g, "%")); break;
    case "ilike": sql = `lower(${c}) LIKE lower(?) ESCAPE '\\'`; params.push(val.replace(/\*/g, "%")); break;
    case "is": sql = val === "null" ? `${c} IS NULL` : val === "true" ? `${c} = 1` : val === "false" ? `${c} = 0` : `${c} IS NULL`; break;
    case "in": {
      const l = decouper(val.replace(/^\(|\)$/g, "")).map(x => x.replace(/^"|"$/g, ""));
      if (!l.length) { sql = "0"; break; }
      sql = `${c} IN (${l.map(() => "?").join(",")})`; l.forEach(x => params.push(filtreValeur(t, col, x))); break;
    }
    case "cs": { /* tableau contient : stocké en JSON texte */
      const l = val.replace(/^[{[]|[}\]]$/g, "").split(",").map(x => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
      sql = l.length ? l.map(() => `EXISTS (SELECT 1 FROM json_each(${c}) WHERE value = ?)`).join(" AND ") : "1";
      l.forEach(x => params.push(x)); break;
    }
    case "ov": {
      const l = val.replace(/^[{[(]|[})\]]$/g, "").split(",").map(x => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
      sql = l.length ? `EXISTS (SELECT 1 FROM json_each(${c}) WHERE value IN (${l.map(() => "?").join(",")}))` : "0";
      l.forEach(x => params.push(x)); break;
    }
    default: throw new Error("opérateur non géré : " + op);
  }
  return neg ? `NOT (${sql})` : sql;
}
function groupeLogique(t, corps, joint, params) {
  const parts = decouper(corps).map(p => {
    const m = p.match(/^(not\.)?(and|or)\((.*)\)$/s);
    if (m) { const s = groupeLogique(t, m[3], m[2] === "and" ? " AND " : " OR ", params); return m[1] ? `NOT (${s})` : `(${s})`; }
    const i = p.indexOf("."); return condition(t, p.slice(0, i), p.slice(i + 1), params);
  });
  return parts.length ? parts.join(joint) : "1";
}

/* --- relations entre tables (clés étrangères) --- */
function relation(parent, enfant) {
  const a = FK.find(f => f[0] === parent && f[2] === enfant);        /* parent.col -> enfant.id : objet */
  if (a) return { type: "un", col: a[1], ref: a[3] };
  const b = FK.find(f => f[0] === enfant && f[2] === parent);        /* enfant.col -> parent.id : liste */
  if (b) return { type: "plusieurs", col: b[1], ref: b[3] };
  return null;
}

/* --- select : colonnes simples + tables liées --- */
function analyserSelect(t, sel) {
  const cols = [], embeds = [];
  for (let s of decouper(sel || "*")) {
    let alias = null; const m = s.match(/^(\w+):(?!:)(.+)$/s); if (m) { alias = m[1]; s = m[2]; }
    const e = s.match(/^([\w]+)(![\w]+)?\((.*)\)$/s);
    if (e) { embeds.push({ nom: alias || e[1], table: e[1], inner: e[2] === "!inner", sel: e[3] }); continue; }
    if (s === "*") { cols.push("*"); continue; }
    const c = s.replace(/::\w+$/, "");
    if (!colOk(t, c)) throw new Error("colonne inconnue : " + t + "." + c);
    cols.push(alias ? { c, alias } : { c });
  }
  return { cols, embeds };
}
const listeCols = (t, cols) => cols.includes("*") || !cols.length ? "*" : cols.map(x => x.alias ? `${qi(x.c)} AS ${qi(x.alias)}` : qi(x.c)).join(",");

async function remplirLiens(env, t, rows, embeds, ctx) {
  for (const e of embeds) {
    if (!tableOk(e.table)) throw new Error("table inconnue : " + e.table);
    const r = relation(t, e.table); if (!r) throw new Error("pas de lien entre " + t + " et " + e.table);
    const pol = ctx.lecture(e.table); if (pol === false) { rows.forEach(x => x[e.nom] = r.type === "un" ? null : []); continue; }
    const sub = e.sel.trim() === "count" ? { cols: [{ c: "count" }], embeds: [] } : analyserSelect(e.table, e.sel);
    if (r.type === "un") {
      const ids = [...new Set(rows.map(x => x[r.col]).filter(v => v != null))];
      const map = new Map();
      for (let i = 0; i < ids.length; i += 90) {
        const part = ids.slice(i, i + 90), p = [...part];
        let w = `${qi(r.ref)} IN (${part.map(() => "?").join(",")})`; if (pol) { w += ` AND (${pol.sql})`; p.push(...pol.params); }
        const cols = sub.cols.includes("*") || !sub.cols.length ? "*" : [...new Set([r.ref, ...sub.cols.map(x => x.c)])].map(qi).join(",");
        const res = await env.DB.prepare(`SELECT ${cols} FROM ${qi(e.table)} WHERE ${w}`).bind(...p).all();
        for (const x of res.results) map.set(String(x[r.ref]), x);
      }
      for (const x of rows) {
        const o = x[r.col] != null ? map.get(String(x[r.col])) : null;
        if (!o) { x[e.nom] = null; continue; }
        const out = {}; if (sub.cols.includes("*") || !sub.cols.length) Object.assign(out, o); else sub.cols.forEach(cc => out[cc.alias || cc.c] = o[cc.c]);
        x[e.nom] = depuisSql(e.table, out);
      }
      if (sub.embeds.length) await remplirLiens(env, e.table, rows.map(x => x[e.nom]).filter(Boolean), sub.embeds, ctx);
    } else {
      const ids = [...new Set(rows.map(x => x[r.ref]).filter(v => v != null))];
      const groupes = new Map(); const compte = sub.cols.length === 1 && sub.cols[0].c === "count";
      for (let i = 0; i < ids.length; i += 90) {
        const part = ids.slice(i, i + 90), p = [...part];
        let w = `${qi(r.col)} IN (${part.map(() => "?").join(",")})`; if (pol) { w += ` AND (${pol.sql})`; p.push(...pol.params); }
        if (compte) {
          const res = await env.DB.prepare(`SELECT ${qi(r.col)} k, count(*) n FROM ${qi(e.table)} WHERE ${w} GROUP BY 1`).bind(...p).all();
          for (const x of res.results) groupes.set(String(x.k), [{ count: x.n }]);
        } else {
          const res = await env.DB.prepare(`SELECT * FROM ${qi(e.table)} WHERE ${w}`).bind(...p).all();
          for (const x of res.results) { const k = String(x[r.col]); if (!groupes.has(k)) groupes.set(k, []); groupes.get(k).push(x); }
        }
      }
      for (const x of rows) {
        let l = groupes.get(String(x[r.ref])) || (compte ? [{ count: 0 }] : []);
        if (!compte) l = l.map(o => { const out = {}; if (sub.cols.includes("*") || !sub.cols.length) Object.assign(out, o); else sub.cols.forEach(cc => out[cc.alias || cc.c] = o[cc.c]); return depuisSql(e.table, out); });
        x[e.nom] = l;
      }
    }
  }
  const inner = embeds.filter(e => e.inner);
  return inner.length ? rows.filter(x => inner.every(e => Array.isArray(x[e.nom]) ? x[e.nom].length : x[e.nom])) : rows;
}

const RESERVES = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict", "columns"]);

function clauseWhere(t, sp, params) {
  const w = [];
  for (const [k, v] of sp) {
    if (RESERVES.has(k)) continue;
    if (k.includes(".")) continue; /* filtres sur tables liées : non gérés (pas utilisés) */
    w.push(condition(t, k, v, params));
  }
  for (const v of sp.getAll("or")) w.push("(" + groupeLogique(t, v.replace(/^\(|\)$/g, ""), " OR ", params) + ")");
  for (const v of sp.getAll("and")) w.push("(" + groupeLogique(t, v.replace(/^\(|\)$/g, ""), " AND ", params) + ")");
  return w;
}
function clauseOrder(t, o) {
  if (!o) return "";
  return " ORDER BY " + decouper(o).map(x => {
    const [c, ...m] = x.split("."); if (!colOk(t, c)) throw new Error("tri inconnu : " + c);
    const desc = m.includes("desc"), nl = m.includes("nullslast") ? " NULLS LAST" : m.includes("nullsfirst") ? " NULLS FIRST" : (desc ? " NULLS LAST" : " NULLS FIRST");
    return qi(c) + (desc ? " DESC" : " ASC") + nl;
  }).join(", ");
}

export async function lire(req, env, t, ctx) {
  const u = new URL(req.url), sp = u.searchParams;
  const pol = ctx.lecture(t);
  const prefer = req.headers.get("prefer") || "", unique = /vnd\.pgrst\.object/.test(req.headers.get("accept") || "");
  if (pol === false) return repondre([], { prefer, unique, total: 0, head: req.method === "HEAD" });
  const params = [], { cols, embeds } = analyserSelect(t, sp.get("select"));
  const w = clauseWhere(t, sp, params);
  if (pol) { w.push(`(${pol.sql})`); params.push(...pol.params); }
  const where = w.length ? " WHERE " + w.join(" AND ") : "";
  let limit = sp.get("limit") != null ? Math.min(+sp.get("limit"), 5000) : 1000, offset = +sp.get("offset") || 0;
  const rg = (req.headers.get("range") || "").match(/^(\d+)-(\d+)$/); if (rg) { offset = +rg[1]; limit = Math.min(+rg[2] - +rg[1] + 1, 5000); }
  let total = null;
  if (/count=(exact|planned|estimated)/.test(prefer)) total = (await env.DB.prepare(`SELECT count(*) n FROM ${qi(t)}${where}`).bind(...params).first()).n;
  if (req.method === "HEAD") return repondre([], { prefer, unique: false, total, head: true });
  /* colonnes nécessaires aux liens */
  let lc = listeCols(t, cols);
  if (lc !== "*") { const besoin = new Set(); for (const e of embeds) { const r = relation(t, e.table); if (r) besoin.add(r.type === "un" ? r.col : r.ref); } for (const b of besoin) if (!cols.some(x => x.c === b)) lc += "," + qi(b) + " AS " + qi("__" + b); }
  const sql = `SELECT ${lc} FROM ${qi(t)}${where}${clauseOrder(t, sp.get("order"))} LIMIT ? OFFSET ?`;
  const res = await env.DB.prepare(sql).bind(...params, limit, offset).all();
  let rows = res.results.map(r => { for (const k of Object.keys(r)) if (k.startsWith("__")) { r[k.slice(2)] = r[k]; } return depuisSql(t, r); });
  if (embeds.length) rows = await remplirLiens(env, t, rows, embeds, ctx);
  for (const r of rows) for (const k of Object.keys(r)) if (k.startsWith("__")) { const b = k.slice(2); delete r[k]; if (lc !== "*" && !cols.some(x => x.c === b)) delete r[b]; }
  return repondre(rows, { prefer, unique, total, offset });
}

export function repondre(rows, o) {
  const h = { "content-type": "application/json" };
  if (o.total != null) { const n = rows.length; h["content-range"] = (n ? `${o.offset || 0}-${(o.offset || 0) + n - 1}` : "*") + "/" + o.total; }
  if (o.head) return new Response(null, { status: 200, headers: h });
  if (o.unique) {
    if (rows.length !== 1) return new Response(JSON.stringify({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${rows.length} rows`, hint: null }), { status: 406, headers: h });
    return new Response(JSON.stringify(rows[0]), { status: 200, headers: h });
  }
  return new Response(JSON.stringify(rows), { status: 200, headers: h });
}

/* --- écritures (contrôlées par ctx.ecriture) --- */
export async function ecrire(req, env, t, ctx) {
  const u = new URL(req.url), sp = u.searchParams, prefer = req.headers.get("prefer") || "";
  const retour = /return=representation/.test(prefer), unique = /vnd\.pgrst\.object/.test(req.headers.get("accept") || "");
  const sel = sp.get("select");
  if (req.method === "POST") {
    let body = await req.json(); const liste = Array.isArray(body) ? body : [body];
    const out = [];
    const upsert = /resolution=(merge|ignore)-duplicates/.test(prefer), ignore = /ignore-duplicates/.test(prefer);
    const conflit = sp.get("on_conflict");
    for (let row of liste) {
      row = await ctx.ecriture(t, "insert", row); if (!row) return err(403, "Action non autorisée", "42501");
      const cols = Object.keys(row).filter(c => colOk(t, c));
      const vals = cols.map(c => versSql(t, c, row[c]));
      let sql = `INSERT INTO ${qi(t)} (${cols.map(qi).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
      if (upsert) {
        const cible = conflit ? conflit.split(",") : SCHEMA[t].pk;
        const maj = cols.filter(c => !cible.includes(c));
        sql += ignore || !maj.length ? ` ON CONFLICT (${cible.map(qi).join(",")}) DO NOTHING` : ` ON CONFLICT (${cible.map(qi).join(",")}) DO UPDATE SET ${maj.map(c => `${qi(c)}=excluded.${qi(c)}`).join(",")}`;
      }
      sql += " RETURNING *";
      try { const r = await env.DB.prepare(sql).bind(...vals).first(); if (r) out.push(depuisSql(t, r)); }
      catch (e) { const m = String(e.message || e); return err(/UNIQUE/.test(m) ? 409 : 400, m, /UNIQUE/.test(m) ? "23505" : "23514"); }
    }
    if (ctx.apres) await ctx.apres(t, "insert", out);
    if (!retour) return new Response(null, { status: 201 });
    return repondre(sel ? out.map(o => garder(t, o, sel)) : out, { unique });
  }
  /* PATCH / DELETE : filtres obligatoires */
  const params = [], w = clauseWhere(t, sp, params);
  if (!w.length) return err(400, "Filtre obligatoire", "21000");
  const pol = ctx.ecritureFiltre(t, req.method === "PATCH" ? "update" : "delete");
  if (pol === false) return err(403, "Action non autorisée", "42501");
  if (pol) { w.push(`(${pol.sql})`); params.push(...pol.params); }
  let out;
  if (req.method === "PATCH") {
    let body = await req.json(); body = await ctx.ecriture(t, "update", body); if (!body) return err(403, "Action non autorisée", "42501");
    const cols = Object.keys(body).filter(c => colOk(t, c)); if (!cols.length) return new Response(null, { status: 204 });
    const r = await env.DB.prepare(`UPDATE ${qi(t)} SET ${cols.map(c => qi(c) + "=?").join(",")} WHERE ${w.join(" AND ")} RETURNING *`).bind(...cols.map(c => versSql(t, c, body[c])), ...params).all();
    out = r.results.map(x => depuisSql(t, x));
  } else {
    const r = await env.DB.prepare(`DELETE FROM ${qi(t)} WHERE ${w.join(" AND ")} RETURNING *`).bind(...params).all();
    out = r.results.map(x => depuisSql(t, x));
  }
  if (ctx.apres) await ctx.apres(t, req.method === "PATCH" ? "update" : "delete", out);
  if (!retour) return new Response(null, { status: 204 });
  return repondre(sel ? out.map(o => garder(t, o, sel)) : out, { unique });
}
function garder(t, o, sel) {
  const { cols } = analyserSelect(t, sel); if (cols.includes("*") || !cols.length) return o;
  const r = {}; cols.forEach(c => r[c.alias || c.c] = o[c.c]); return r;
}

/* Même normalisation que dans Supabase : minuscules, sans accents, lettres peules simplifiées */
export function normaliser(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ɓ/g, "b").replace(/ɗ/g, "d").replace(/ŋ/g, "n").replace(/ƴ/g, "y").replace(/['’]/g, "");
}
