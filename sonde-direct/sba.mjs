// Repère les flux officiels (HLS) des chaînes de la radiodiffusion saoudienne (saudiatv.sba.sa) : résultat à relire.
import { chromium } from "playwright";
import fs from "node:fs";
const out = [];
const b = await chromium.launch();
const p0 = await b.newPage();
let liens = [];
try {
  await p0.goto("https://saudiatv.sba.sa/TV-Channel-1", { waitUntil: "domcontentloaded", timeout: 60000 }); await p0.waitForTimeout(5000);
  liens = await p0.$$eval("a[href*='Channel-']", as => [...new Set(as.map(a => a.href))]);
} catch (e) { out.push("liste: " + e.message); }
out.push("LIENS " + liens.length); liens.forEach(l => out.push("L " + decodeURIComponent(l)));
if (!liens.length) liens = ["https://saudiatv.sba.sa/Channel-%D9%82%D9%86%D8%A7%D8%A9-%D8%A7%D9%84%D9%82%D8%B1%D8%A7%D9%86-%D8%A7%D9%84%D9%83%D8%B1%D9%8A%D9%85--11", "https://www.sba.sa/ar", "https://sba.sa/TVChannel"];
const cibles = liens.filter(l => /قرآن|قران|سنة|السنة|Quran|Sunna/i.test(decodeURIComponent(l))).slice(0, 8);
if (!cibles.length) cibles.push(...liens.slice(0, 12));
for (const u of cibles) {
  const p = await b.newPage(), vus = new Set();
  p.on("request", r => { const x = r.url(); if (/\.m3u8|\.mpd|manifest/i.test(x)) vus.add(x); });
  try { await p.goto(u, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.waitForTimeout(12000); try { await p.click("video, .vjs-big-play-button, button[title*='Play'], .play", { timeout: 3000 }); await p.waitForTimeout(6000); } catch (e) {} }
  catch (e) { out.push("ERR " + u + " " + e.message); }
  const src = await p.$$eval("video, source", v => v.map(x => x.src || x.currentSrc).filter(Boolean)).catch(() => []);
  out.push("== " + decodeURIComponent(u)); vus.forEach(x => out.push("M3U8 " + x)); src.forEach(x => out.push("SRC " + x));
  await p.close();
}
await b.close();
fs.writeFileSync("sonde-direct/sba-resultat.txt", out.join("\n") + "\n"); console.log(out.join("\n"));
