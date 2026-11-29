// Versets de la carte de l'Accueil : texte arabe (Uthmani) et traductions officielles QuranEnc,
// copiés tels quels (fr, ff, ha), avec la version de chaque traduction.
import fs from "node:fs";
const REFS = JSON.parse(fs.readFileSync("import-coran/versets-carte-liste.json", "utf8"));
const CLES = { fr: "french_rashid", ff: "fulani_rwwad", ha: "hausa_gummi" };
const api = async u => { for (let i = 1; i <= 4; i++) { try { const r = await fetch("https://quranenc.com/api/v1/" + u); if (!r.ok) throw new Error(r.status); return await r.json(); } catch (e) { if (i === 4) throw e; await new Promise(o => setTimeout(o, 2000 * i)); } } };
const versions = {};
for (const [lg, k] of Object.entries(CLES)) { const l = (await api(`translations/list/${lg}`)).translations || []; const t = l.find(x => x.key === k); versions[lg] = t ? t.version : ""; }
const out = { source: "QuranEnc.com", cles: CLES, versions, maj: new Date().toISOString().slice(0, 10), v: {} };
for (const ref of REFS) {
  const [s, a] = ref.split(":"), [a1, a2] = a.split("-").map(Number), e = { ar: [], fr: [], ff: [], ha: [] };
  for (let n = a1; n <= (a2 || a1); n++) {
    for (const [lg, k] of Object.entries(CLES)) {
      const r = (await api(`translation/aya/${k}/${s}/${n}`)).result || {};
      if (lg === "fr") e.ar.push(r.arabic_text || "");
      e[lg].push(r.translation || "");
    }
  }
  out.v[ref] = e;
  console.log(ref, e.ar.join(" ").slice(0, 60));
}
fs.writeFileSync("coran/versets-carte.json", JSON.stringify(out, null, 1));
