// Liste les textes de l'interface (français) qui ne sont pas encore dans le dictionnaire DICO de l'application.
// Résultat : maj/i18n-cles.json, lu par la fonction de traduction (lumu-traduire).
import fs from "node:fs";
const src = fs.readFileSync("app/src/app/assets/index.html", "utf8");
const a = src.indexOf("const DICO = {"); let d = 0, i = a + 13;
for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (!d) break; } }
const DICO = new Function("return " + src.slice(a + 13, i + 1))();
const corps = src.slice(0, a) + src.slice(i + 1);
const vus = new Set();
const ajouter = s => {
  if (!s) return; s = s.replace(/\s+/g, " ").trim();
  const m = s.match(/^([^\p{L}\p{N}]+)(.+)$/u); if (m) s = m[2].trim();
  s = s.replace(/[\s:·,]+$/u, "").trim();
  if (s.length < 2 || s.length > 220) return;
  if (!/\p{L}{2}/u.test(s) || /[؀-ۿ]/.test(s)) return;      // pas d'arabe (déjà dans sa langue)
  if (/[{}<>=;]|\\[nu]|https?:|\.(png|jpg|mp3|json|js)\b|^[a-z0-9_-]+$/.test(s)) return; // code, URL, identifiants
  if (!/[a-zàâçéèêëîïôûùüÿœ]/i.test(s) || !/\s|[éèàçùêâîôû]/.test(s) && s.length < 4) return;
  if (/&&|\|\||=>|\w\.\w|\(\)|SVG|^\w+:\s*'|'$|^\d+\s*(&&|\|\|)|\besc\(|\bjoin\(|^[a-z]+\(|^\d+ [A-Z]|\?\s*"/.test(s)) return;
  if (DICO[s]) return;
  vus.add(s);
};
for (const m of corps.matchAll(/\b(?:trad|t|toast)\(\s*"((?:[^"\\$]|\\.)*)"/g)) ajouter(m[1].replace(/\\"/g, '"'));
for (const m of corps.matchAll(/\b(?:trad|toast)\(\s*'((?:[^'\\$]|\\.)*)'/g)) ajouter(m[1]);
for (const m of corps.matchAll(/>([^<>`${}]{2,220})</g)) ajouter(m[1]);
for (const m of corps.matchAll(/(?:placeholder|aria-label|title|alt)="([^"$`{}]{2,200})"/g)) ajouter(m[1]);
const l = [...vus].filter(s => !/^(true|false|null|undefined|function|return|const|let)\b/.test(s)).sort();
fs.writeFileSync("maj/i18n-cles.json", JSON.stringify({ maj: new Date().toISOString().slice(0, 10), cles: l }));
console.log(l.length, "textes hors dictionnaire");
