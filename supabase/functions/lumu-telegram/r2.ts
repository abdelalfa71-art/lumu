// Accès à Cloudflare R2 (API compatible S3, signature AWS v4).
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sha256(d: string | Uint8Array) { return hex(await crypto.subtle.digest("SHA-256", typeof d === "string" ? enc.encode(d) : d)); }
async function hmac(k: ArrayBuffer | Uint8Array, d: string) {
  const key = await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return await crypto.subtle.sign("HMAC", key, enc.encode(d));
}
const encKey = (k: string) => k.split("/").map((p) => encodeURIComponent(p).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())).join("/");

export type R2 = { access: string; secret: string; endpoint: string; bucket: string };

// Requête signée. body : flux ou octets ; payload non signé (autorisé par R2).
export async function r2(c: R2, method: string, key: string, opts: { query?: Record<string, string>; body?: BodyInit | null; headers?: Record<string, string> } = {}) {
  const host = new URL(c.endpoint).host;
  const path = `/${c.bucket}${key ? "/" + encKey(key) : ""}`;
  const q = Object.entries(opts.query || {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const date = now.slice(0, 8);
  const h: Record<string, string> = { host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": now };
  for (const [k, v] of Object.entries(opts.headers || {})) h[k.toLowerCase()] = v;
  const noms = Object.keys(h).sort();
  const canon = [method, path, q, noms.map((k) => `${k}:${String(h[k]).trim()}\n`).join(""), noms.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const scope = `${date}/auto/s3/aws4_request`;
  const aSigner = ["AWS4-HMAC-SHA256", now, scope, await sha256(canon)].join("\n");
  let k = await hmac(enc.encode("AWS4" + c.secret), date);
  k = await hmac(k, "auto"); k = await hmac(k, "s3"); k = await hmac(k, "aws4_request");
  const sig = hex(await hmac(k, aSigner));
  const auth = `AWS4-HMAC-SHA256 Credential=${c.access}/${scope}, SignedHeaders=${noms.join(";")}, Signature=${sig}`;
  const hh: Record<string, string> = { ...h, authorization: auth }; delete hh.host;
  return await fetch(`https://${host}${path}${q ? "?" + q : ""}`, { method, headers: hh, body: opts.body ?? null, ...(opts.body && typeof opts.body !== "string" && !(opts.body instanceof Uint8Array) ? { duplex: "half" } : {}) } as any);
}

// Lit les 3 informations de clé dans un texte libre (ordre indifférent).
export function lireCle(t: string) {
  const endpoint = (t.match(/https:\/\/[a-z0-9]{32}\.(?:eu\.|fedramp\.)?r2\.cloudflarestorage\.com/i) || [])[0];
  const sansUrl = t.replace(/https?:\/\/\S+/g, " ");
  const access = (sansUrl.match(/\b[a-f0-9]{32}\b/i) || [])[0];
  const secret = (sansUrl.match(/\b[a-f0-9]{64}\b/i) || [])[0];
  return { access, secret, endpoint };
}
