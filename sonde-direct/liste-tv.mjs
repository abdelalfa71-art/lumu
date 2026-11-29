// Liste les chaînes religieuses islamiques (arabe, haoussa, français) des listes publiques iptv-org qui répondent : à relire avant ajout.
import fs from "node:fs";
const L = ["https://iptv-org.github.io/iptv/categories/religious.m3u", "https://iptv-org.github.io/iptv/languages/hau.m3u", "https://iptv-org.github.io/iptv/countries/ng.m3u", "https://iptv-org.github.io/iptv/countries/ne.m3u"];
const vus = new Map();
for (const u of L) { try { const t = await (await fetch(u)).text(); const l = t.split("\n"); for (let i = 0; i < l.length; i++) if (l[i].startsWith("#EXTINF")) { const url = (l[i + 1] || "").trim(); if (!/^https:/.test(url) || vus.has(url)) continue; const g = (/group-title="([^"]*)"/.exec(l[i]) || [])[1] || ""; const lg = (/tvg-language="([^"]*)"/.exec(l[i]) || [])[1] || ""; vus.set(url, { nom: l[i].split(",").pop().trim(), g, lg, src: u.split("/").slice(-2).join("/") }); } } catch (e) {} }
const out = [];
const ok = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "user-agent": "Mozilla/5.0" } }); return r.ok && (await r.text()).includes("#EXTM3U"); } catch (e) { return false; } };
for (const [url, c] of vus) { if (!/religious|hau/i.test(c.src + c.g) && !/islam|quran|sunna|hausa|musulm|muslim/i.test(c.nom)) continue; out.push(`${await ok(url) ? "OK" : "--"}\t${c.nom}\t${c.g}\t${c.src}\t${url}`); }
fs.writeFileSync("sonde-direct/liste-tv.txt", out.join("\n") + "\n"); console.log(out.length);
