// Directs sans YouTube : cherche dans les listes publiques (iptv-org) les flux HLS des chaînes du Coran, de la Sunna, de La Mecque et de Médine,
// vérifie qu'ils répondent, et écrit maj/directs-hls.json (lu par l'application, qui garde YouTube en secours).
import fs from "node:fs";
const LISTES = ["https://iptv-org.github.io/iptv/countries/ng.m3u", "https://iptv-org.github.io/iptv/countries/sa.m3u", "https://iptv-org.github.io/iptv/categories/religious.m3u", "https://iptv-org.github.io/iptv/languages/ara.m3u"];
const VOULUES = [["sunna_ng", /^sunna tv/i], ["iqraa_coran", /iqraa quran/i], ["qatar_coran", /qatar tv the holy quran/i], ["koweit_coran", /^alquran/i], ["sharjah_coran", /sharjah radio quran/i], ["bahrein_coran", /bahrain quran/i], ["makkah_tv", /makkah tv/i], ["istiqama", /alistiqama/i], ["peace", /peace tv english/i], ["coran", /quran|qur'?an|قرآن|القران/i], ["mecque", /saudi.*quran|holy quran radio|ksa.*quran|makkah|mecca/i], ["medine", /sunnah|sunna|السنة|madinah|medina|nabawi/i], ["zad", /zad/i], ["iqraa", /iqraa|iqra/i], ["huda", /huda/i]];
const cand = [];
for (const u of LISTES) {
  try {
    const t = await (await fetch(u, { signal: AbortSignal.timeout(30000) })).text();
    const l = t.split("\n");
    for (let i = 0; i < l.length; i++) if (l[i].startsWith("#EXTINF")) { const nom = l[i].split(",").pop().trim(); const url = (l[i + 1] || "").trim(); if (/^https:\/\//.test(url)) cand.push({ nom, url, liste: u }); }
  } catch (e) { console.log("liste", u, e.message); }
}
const ok = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } }); if (!r.ok) return false; const t = await r.text(); return t.includes("#EXTM3U"); } catch (e) { return false; } };
const res = { maj: new Date().toISOString(), source: "iptv-org", chaines: {} }, journal = [];
for (const [k, re] of VOULUES) {
  const l = cand.filter(c => re.test(c.nom));
  for (const c of l) { const bon = await ok(c.url); journal.push(`${k}\t${bon ? "OK" : "--"}\t${c.nom}\t${c.url}`); if (bon && !res.chaines[k]) res.chaines[k] = { nom: c.nom, url: c.url }; }
}
fs.writeFileSync("maj/directs-hls.json", JSON.stringify(res, null, 1) + "\n");
fs.writeFileSync("sonde-direct/hls-resultat.txt", journal.join("\n") + "\n");
console.log(journal.join("\n"));
