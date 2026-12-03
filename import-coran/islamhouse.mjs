// Catalogue IslamHouse.com (API publique) : audios et vidéos en foulfouldé, français et haoussa.
// Les fichiers restent chez IslamHouse (lecture directe depuis leur serveur), avec la source et les auteurs cités.
import fs from "node:fs";
import { execFile } from "node:child_process";
/* Durée des audios (ffprobe lit seulement le début du fichier) ; gardée d'une semaine sur l'autre */
const duree = url => new Promise(ok => execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", url], { timeout: 45000 }, (e, out) => ok(e ? 0 : Math.round(parseFloat(out) || 0))));
async function enParallele(l, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < l.length) { const k = i++; await f(l[k]); } })); }
const K = "paV29H2gm56kvLPy", LANGUES = (process.env.IH_LANGUES || "ff,fr,ha").split(",").map(x => x.trim()).filter(Boolean), TYPES = ["audios", "videos"];
/* Grandes langues : on limite chaque passage (pages, durées, affiches) ; le reste vient les semaines suivantes */
const MAX_PAGES = +process.env.IH_PAGES || 60, MAX_DUREES = +process.env.IH_DUREES || 1e9, MAX_AFFICHES = +process.env.IH_AFFICHES || 1e9;
const api = async u => { for (let i = 1; i <= 4; i++) { try { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return await r.json(); } catch (e) { if (i === 4) return null; await new Promise(o => setTimeout(o, 2000 * i)); } } };
fs.mkdirSync("maj/islamhouse", { recursive: true });
const resume = {};
for (const lg of LANGUES) {
  const cat = { langue: lg, source: "IslamHouse.com", maj: new Date().toISOString().slice(0, 10), audios: [], videos: [] };
  for (const ty of TYPES) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const j = await api(`https://api3.islamhouse.com/v3/${K}/main/${ty}/${lg}/${lg}/${page}/50/json`);
      const l = (j && j.data) || []; if (!l.length) break;
      l.forEach(x => {
        const att = (x.attachments || []).filter(a => /^https:\/\//.test(a.url) && /^(MP3|MP4|M4A)$/i.test(a.extension_type || "")).map(a => [a.description || x.title, a.url, a.size || ""]);
        if (!att.length) return;
        cat[ty].push({ id: x.id, t: x.title, d: (x.description || "").slice(0, 300), a: (x.prepared_by || []).filter(p => p.title && p.kind !== "publisher").map(p => p.title.replace(/\s+/g, " ").trim()).slice(0, 3), img: x.image || "", att, date: x.add_date });
      });
      if (l.length < 50) break;
    }
  }
  const ancien = fs.existsSync(`maj/islamhouse/${lg}.json`) ? JSON.parse(fs.readFileSync(`maj/islamhouse/${lg}.json`, "utf8")) : { audios: [] };
  const connu = new Map(); (ancien.audios || []).forEach(x => x.att.forEach(a => { if (a[3]) connu.set(a[1], a[3]); }));
  const aMesurer = []; cat.audios.forEach(x => x.att.forEach(a => { if (connu.has(a[1])) a[3] = connu.get(a[1]); else aMesurer.push(a); }));
  aMesurer.length = Math.min(aMesurer.length, MAX_DUREES);
  await enParallele(aMesurer, 8, async a => { a[3] = await duree(a[1]); });
  console.log(lg, "durées mesurées :", aMesurer.length);
  /* Affiche des vidéos : une image tirée de la vidéo elle-même (vers 20 % de la durée, après le générique) ; gardée d'une semaine sur l'autre */
  fs.mkdirSync("maj/islamhouse/vignettes", { recursive: true });
  let tirees = 0;
  let essais = 0;
  await enParallele(cat.videos, 8, async x => {
    const f = `maj/islamhouse/vignettes/${x.id}.jpg`, g = `maj/islamhouse/vignettes/${x.id}-v.jpg`, brut = id => `https://raw.githubusercontent.com/abdelalfa71-art/lumu/main/${id}`;
    if (fs.existsSync(g)) { x.img = brut(g); return; }
    if (++essais > MAX_AFFICHES) { if (fs.existsSync(f)) x.img = brut(f); return; }
    const mp4 = x.att[0][1], d = await duree(mp4);
    for (const t of [d > 60 ? Math.round(d * 0.2) : 0, 25, 6].filter(Boolean)) {
      const fait = await new Promise(o => execFile("ffmpeg", ["-y", "-v", "error", "-ss", String(t), "-i", mp4, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "7", g], { timeout: 120000 }, e => o(!e && fs.existsSync(g) && fs.statSync(g).size > 3000)));
      if (fait) { x.img = brut(g); tirees++; if (fs.existsSync(f)) fs.unlinkSync(f); return; }
    }
    if (fs.existsSync(f)) x.img = brut(f);
  });
  console.log(lg, "affiches tirées des vidéos :", tirees);
  fs.writeFileSync(`maj/islamhouse/${lg}.json`, JSON.stringify(cat));
  resume[lg] = { audios: cat.audios.length, videos: cat.videos.length, fichiers: [...cat.audios, ...cat.videos].reduce((t, x) => t + x.att.length, 0) };
  console.log(lg, JSON.stringify(resume[lg]));
}
/* Index de toutes les langues présentes (chaque langue peut être mise à jour par un passage différent) */
const tout = {}; for (const f of fs.readdirSync("maj/islamhouse").filter(f => /^[a-z]{2}\.json$/.test(f))) { const lg = f.slice(0, 2); if (resume[lg]) { tout[lg] = resume[lg]; continue; } try { const c = JSON.parse(fs.readFileSync("maj/islamhouse/" + f, "utf8")); tout[lg] = { audios: c.audios.length, videos: c.videos.length, fichiers: [...c.audios, ...c.videos].reduce((t, x) => t + x.att.length, 0) }; } catch (e) {} }
fs.writeFileSync("maj/islamhouse/index.json", JSON.stringify({ source: "IslamHouse.com", maj: new Date().toISOString().slice(0, 10), langues: tout }, null, 1));
