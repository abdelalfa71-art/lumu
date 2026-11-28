// Recherche de nouvelles sources audio publiques (archive.org + annuaire des podcasts Apple) : résultat à relire avant ajout.
import fs from "node:fs";
const ARCHIVE = ["fulfulde", "foulfouldé", "fulfulde tafsir", "pulaar tafsir", "pular islam", "fulbe", "peul coran", "tafsir peul", "wazou", "adamawa islam", "cours islamique français", "tafsir français", "rappel islam français", "sira prophète français", "hausa tafseer", "fulani quran"];
const ITUNES = ["tafsir peul", "pulaar islam", "fulfulde", "cours islamique", "tafsir coran français", "rappel islamique", "sira prophète", "hadith français", "aqida", "fiqh malikite", "tafseer hausa", "wa'azi hausa", "islam pular", "coran récitation"];
const out = [];
for (const q of ARCHIVE) {
  try {
    const u = "https://archive.org/advancedsearch.php?q=" + encodeURIComponent(`(${q}) AND mediatype:audio`) + "&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=language&fl[]=item_size&fl[]=downloads&rows=40&sort[]=downloads+desc&output=json";
    const j = await (await fetch(u, { signal: AbortSignal.timeout(60000) })).json();
    out.push(`## archive « ${q} » : ${j.response.numFound}`);
    for (const d of j.response.docs) out.push(`A\t${d.identifier}\t${String(d.title || "").slice(0, 90)}\t${[].concat(d.creator || "").join(",").slice(0, 50)}\t${[].concat(d.language || "").join(",")}\t${d.downloads || 0}\t${Math.round((d.item_size || 0) / 1e6)}Mo`);
  } catch (e) { out.push(`## archive « ${q} » : erreur ${e.message}`); }
}
for (const q of ITUNES) {
  try {
    const j = await (await fetch("https://itunes.apple.com/search?media=podcast&limit=40&term=" + encodeURIComponent(q), { signal: AbortSignal.timeout(60000) })).json();
    out.push(`## podcasts « ${q} » : ${j.resultCount}`);
    for (const d of j.results) out.push(`P\t${d.feedUrl || ""}\t${String(d.collectionName || "").slice(0, 90)}\t${String(d.artistName || "").slice(0, 50)}\t${d.trackCount || 0}\t${d.country || ""}\t${(d.releaseDate || "").slice(0, 10)}`);
  } catch (e) { out.push(`## podcasts « ${q} » : erreur ${e.message}`); }
}
fs.writeFileSync("import-coran/resultat-audio.txt", out.join("\n") + "\n");
console.log(out.length, "lignes");
