// Robot Telegram de Lumu : reçoit les audios et vidéos des canaux choisis (ou transférés en privé) et les publie dans Lumu.
// Audios de 20 Mo au plus : importés ici tout de suite. Vidéos et gros fichiers : robot GitHub (telegram-gros.yml), toutes les 30 minutes.
// Imams autonomes : un imam relie son compte avec /start IMAM-XXXXXX (code donné dans Lumu Admin) ; tout ce qu'il envoie est publié à son nom.
// Photo : un imam relié envoie une photo (ou son logo) ; elle devient l'image de son compte dans Lumu.
// /r2 (équipe Lumu seulement) : reçoit la clé Cloudflare R2 pour le transfert des médias ; le message est effacé aussitôt.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { r2, lireCle } from "./r2.ts";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CHAINE_LUMU = "1c7bab36-56f0-4405-886b-3bb1659206c7";
const MAX = 20 * 1024 * 1024;
const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info" } });
let SECRETS: Record<string, string> | null = null;
async function secrets() {
  if (SECRETS) return SECRETS;
  const { data } = await sb.from("lumu_secrets").select("k,v").in("k", ["telegram_bot_token", "telegram_secret", "telegram_code", "telegram_bot_nom", "telegram_api_hash"]);
  SECRETS = Object.fromEntries((data || []).map((x: any) => [x.k, x.v])); return SECRETS!;
}
async function tg(m: string, p: Record<string, unknown>) {
  const S = await secrets();
  const r = await fetch(`https://api.telegram.org/bot${S.telegram_bot_token}/${m}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
  return await r.json();
}
const dire = (chat: number, text: string) => tg("sendMessage", { chat_id: chat, text, disable_web_page_preview: true }).catch(() => {});
/* Clé Cloudflare R2 : message effacé, clé testée puis enregistrée pour le transfert des médias */
async function cleR2(chat: number, m: any) {
  await tg("deleteMessage", { chat_id: chat, message_id: m.message_id }).catch(() => null);
  const c = lireCle(m.text || "");
  if (!c.access || !c.secret || !c.endpoint) return dire(chat, "🔑 Message effacé. Je n'ai pas trouvé les 3 informations.\nRenvoyez /r2 puis, sur 3 lignes : l'Access Key ID, la Secret Access Key et l'adresse https://…r2.cloudflarestorage.com");
  const bucket = (await sb.from("r2_config").select("v").eq("k", "r2_bucket").maybeSingle()).data?.v || "lumu-media";
  const r: any = await r2({ ...c, bucket } as any, "GET", "", { query: { "list-type": "2", "max-keys": "1" } }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
  if (!r.ok) return dire(chat, `🔑 Message effacé, mais Cloudflare refuse cette clé (erreur ${r.status}). Vérifiez qu'elle a « Object Read & Write » sur le bucket ${bucket}, puis renvoyez /r2.\n${String(await r.text()).slice(0, 200)}`);
  for (const [k, v] of [["r2_access", c.access], ["r2_secret", c.secret], ["r2_endpoint", c.endpoint], ["r2_bucket", bucket]]) await sb.from("r2_config").upsert({ k, v, updated_at: new Date().toISOString() });
  return dire(chat, `✅ Clé R2 reçue et vérifiée (bucket ${bucket}). Votre message a été effacé. Le transfert des médias démarre dans les 2 minutes.`);
}
/* Photo de l'imam : la plus grande taille envoyée devient l'image de son compte */
async function photoImam(chat: number, nom: string, photos: any[]) {
  try {
    const p = photos[photos.length - 1]; const S = await secrets();
    if ((p.file_size || 0) > 8 * 1024 * 1024) return dire(chat, "⚠️ Photo trop lourde. Envoyez-la comme photo (pas comme fichier).");
    const g = await tg("getFile", { file_id: p.file_id }); if (!g.ok) throw new Error(g.description || "getFile");
    const r = await fetch(`https://api.telegram.org/file/bot${S.telegram_bot_token}/${g.result.file_path}`); if (!r.ok) throw new Error("téléchargement " + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    const chemin = `imams/${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from("yt-media").upload(chemin, buf, { contentType: "image/jpeg", upsert: false }); if (up.error) throw up.error;
    const url = sb.storage.from("yt-media").getPublicUrl(chemin).data.publicUrl;
    const ex = (await sb.from("yt_imams").select("nom").eq("nom", nom).maybeSingle()).data;
    const res = ex ? await sb.from("yt_imams").update({ photo_url: url, maj: new Date().toISOString() }).eq("nom", nom) : await sb.from("yt_imams").insert({ nom, photo_url: url });
    if (res.error) throw res.error;
    await sb.from("yt_audit_logs").insert({ action: "imam_photo", cible_type: "imam", cible_id: nom, details: { chemin } });
    return dire(chat, `✅ Photo enregistrée. Elle s'affiche maintenant sur votre compte « ${nom} » dans Lumu.`);
  } catch (e) { return dire(chat, "❌ La photo n'a pas pu être enregistrée. Réessayez dans un moment."); }
}
function media(m: any) {
  if (m.audio) return { f: m.audio, nom: m.audio.file_name || "", titre: [m.audio.performer, m.audio.title].filter(Boolean).join(" - "), mime: m.audio.mime_type || "audio/mpeg", duree: m.audio.duration, video: false };
  if (m.voice) return { f: m.voice, nom: "", titre: "", mime: m.voice.mime_type || "audio/ogg", duree: m.voice.duration, video: false };
  if (m.video) return { f: m.video, nom: m.video.file_name || "", titre: "", mime: m.video.mime_type || "video/mp4", duree: m.video.duration, video: true };
  if (m.document && /^audio\//.test(m.document.mime_type || "")) return { f: m.document, nom: m.document.file_name || "", titre: "", mime: m.document.mime_type, duree: null, video: false };
  if (m.document && /^video\//.test(m.document.mime_type || "")) return { f: m.document, nom: m.document.file_name || "", titre: "", mime: m.document.mime_type, duree: null, video: true };
  return null;
}
const EXT: Record<string, string> = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/aac": "aac", "audio/amr": "amr", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm" };
/* Titre « naturel » du fichier (légende, titre de l'audio, nom du fichier) ; vide s'il n'y en a pas */
function baseDe(row: any) {
  let leg = (row.legende || "").split("\n")[0].trim().replace(/^\s*<unknown>\s*-\s*/i, "");
  if (/^(fichier audio de|fichier vidéo de|envoyé depuis|sent from|https?:\/\/|t\.me\/)/i.test(leg) || !/\p{L}/u.test(leg)) leg = "";
  const nom = (row.nom || "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/\(\s*\d+\s*k\s*\)/gi, "").replace(/[_]+/g, " ").trim();
  const brut = /^(audio|voice|record|rec|ptt|aud|vid|video|whatsapp audio|img|vn|note vocale|enregistrement)[\s\-_]*[\d\s\-_.:]*(wa\d+)?[\s\-_()\d]*$/i.test(nom) || /^audio from /i.test(nom) || /^(whatsapp|telegram) (audio|ptt)/i.test(nom);
  const nomOk = /\p{L}{3,}/u.test(nom) && !brut ? nom : "";
  return leg || row.titre_audio || nomOk || "";
}
function titreDe(row: any, regle: any, n: number | null) {
  const base = baseDe(row) || (row.nom || "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_]+/g, " ").trim() || "Audio";
  let t = (regle.modele || "{titre}").replace(/\{titre\}/g, base).replace(/\{imam\}/g, regle.auteur || "").replace(/\{canal\}/g, regle.titre || "");
  if (n !== null) t = t.replace(/\{n\}/g, String(n).padStart(regle.chiffres || 2, "0"));
  return t.replace(/\s{2,}/g, " ").trim().slice(0, 150);
}
/* Audio sans titre (nom de fichier WhatsApp, note vocale…) : « Nom de l'imam 001 », numéroté tout seul */
async function titreImam(imp: any, regle: any) {
  if (!regle.auteur || baseDe(imp) || (regle.modele && regle.modele !== "{titre}")) return null;
  const x = await sb.rpc("lumu_imam_numero", { p_nom: regle.auteur });
  const n = (x.data as number) || 1;
  return `${regle.auteur} ${String(n).padStart(3, "0")}`.slice(0, 150);
}
async function importer(imp: any, regle: any, notifier?: number) {
  try {
    if ((imp.taille || 0) > MAX || /^video\//.test(imp.mime || "")) {
      const S = await secrets();
      const video = /^video\//.test(imp.mime || "");
      let titre: string | null = await titreImam(imp, regle);
      if (!titre && /\{n\}/.test(regle.modele || "")) { const x = await sb.rpc("lumu_telegram_numero", { p_chat: regle.chat_id }); titre = titreDe(imp, regle, (x.data as number) ?? 1); }
      else if (!titre && regle.modele && regle.modele !== "{titre}") titre = titreDe(imp, regle, null);
      await sb.from("lumu_telegram_imports").update({ statut: "trop_gros", titre, auteur: imp.auteur || regle.auteur || null, detail: S.telegram_api_hash ? (video ? "Vidéo : import automatique (toutes les 30 min)" : "Gros fichier : import automatique (toutes les 30 min)") : "Clés d'application Telegram nécessaires (Lumu Admin › Telegram)", maj: new Date().toISOString() }).eq("id", imp.id);
      if (notifier) await dire(notifier, S.telegram_api_hash ? `⏳ « ${titre || imp.nom || (video ? "vidéo" : "audio")} » sera publié${regle.auteur ? " au nom de " + regle.auteur : ""} dans moins de 30 minutes.` : `⚠️ « ${imp.nom || (video ? "vidéo" : "audio")} » : ajoutez les clés d'application Telegram dans Lumu Admin › Telegram pour qu'il soit importé.`);
      return;
    }
    await sb.from("lumu_telegram_imports").update({ statut: "en_cours", maj: new Date().toISOString() }).eq("id", imp.id);
    const S = await secrets();
    const g = await tg("getFile", { file_id: imp.file_id }); if (!g.ok) throw new Error("getFile : " + (g.description || "erreur"));
    const r = await fetch(`https://api.telegram.org/file/bot${S.telegram_bot_token}/${g.result.file_path}`); if (!r.ok) throw new Error("téléchargement " + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    const mime = imp.mime || "audio/mpeg", ext = EXT[mime] || ((g.result.file_path.split(".").pop() || "mp3").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5)) || "mp3";
    const id = crypto.randomUUID(), chemin = `telegram/${Math.abs(imp.chat_id || 0)}/${id}.${ext}`;
    const up = await sb.storage.from("yt-media").upload(chemin, buf, { contentType: mime, upsert: false }); if (up.error) throw up.error;
    let titre = await titreImam(imp, regle);
    if (!titre) {
      let n: number | null = null;
      if (/\{n\}/.test(regle.modele || "")) { const x = await sb.rpc("lumu_telegram_numero", { p_chat: regle.chat_id }); n = (x.data as number) ?? 1; }
      titre = titreDe(imp, regle, n);
    }
    const ins = await sb.from("yt_contenus").insert({ id, channel_id: CHAINE_LUMU, title: titre, type: "audio", category: regle.categorie || "Cours", langue_contenu: regle.langue || null, auteur: regle.auteur || null,
      description: regle.imam ? "Publié par " + regle.auteur + " (Telegram)" : (regle.chat_id && regle.titre ? "Source : " + regle.titre + " (Telegram)" : null), fichier_path: chemin, duration_seconds: imp.duree > 0 && imp.duree <= 43200 ? imp.duree : null, taille_octets: buf.length, mime, status: "published", published_at: new Date().toISOString() }).select("id").single();
    if (ins.error) { await sb.storage.from("yt-media").remove([chemin]); throw ins.error; }
    await sb.from("lumu_telegram_imports").update({ statut: "ok", titre, contenu_id: id, detail: null, maj: new Date().toISOString() }).eq("id", imp.id);
    if (notifier) await dire(notifier, `✅ Publié dans Lumu : ${titre}${regle.auteur ? " — " + regle.auteur : ""}`);
  } catch (e) {
    /* Erreur de téléchargement : le robot GitHub (MTProto) reprendra le fichier */
    await sb.from("lumu_telegram_imports").update({ statut: "trop_gros", auteur: imp.auteur || regle.auteur || null, detail: "Reprise automatique : " + String((e as any)?.message || e).slice(0, 200), maj: new Date().toISOString() }).eq("id", imp.id);
  }
}
async function estAdmin(req: Request) {
  const a = req.headers.get("authorization") || ""; if (!a.startsWith("Bearer ")) return false;
  const u = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: a } } });
  const { data } = await u.rpc("yt_est_admin"); return data === true;
}
const nomTg = (f: any) => [f?.first_name, f?.last_name].filter(Boolean).join(" ") || f?.username || "";
async function message(m: any) {
  const chat = m.chat || {}, prive = chat.type === "private";
  const md = media(m);
  let imam: any = null;
  if (prive) {
    const txt = (m.text || "").trim();
    if (txt.startsWith("/start")) {
      const code = (txt.split(/\s+/)[1] || "").trim(), S = await secrets();
      /* Code d'imam : relie ce compte Telegram à l'imam ; tout ce qu'il envoie sera publié à son nom */
      if (/^IMAM-[0-9A-F]{6}$/i.test(code)) {
        const p = (await sb.from("lumu_imams_profils").select("nom").eq("code", code.toUpperCase()).maybeSingle()).data;
        if (!p) return dire(chat.id, "❌ Code inconnu ou déjà utilisé. Demandez un nouveau code à l'équipe Lumu.");
        await sb.from("lumu_imams_profils").update({ tg_id: null }).eq("tg_id", m.from.id);
        await sb.from("lumu_imams_profils").update({ tg_id: m.from.id, code: null, maj: new Date().toISOString() }).eq("nom", p.nom);
        await sb.from("lumu_telegram_utilisateurs").upsert({ tg_id: m.from.id, nom: nomTg(m.from) });
        await sb.from("yt_audit_logs").insert({ action: "imam_relie", cible_type: "imam", cible_id: p.nom, details: { tg: m.from.id } });
        return dire(chat.id, `✅ Assalamou alaykoum ! Votre compte est relié à Lumu au nom de « ${p.nom} ».\n\nEnvoyez-moi vos audios et vos vidéos (ou transférez-les) : je les publie dans Lumu à votre nom.\n• Le titre est repris de la légende ou du nom du fichier.\n• Sans titre, ils sont numérotés tout seuls.\n• Un audio déjà publié n'est pas publié deux fois.\n• Envoyez une photo (ou votre logo) : elle devient l'image de votre compte.`);
      }
      if (code && S.telegram_code && code.toUpperCase() === S.telegram_code.toUpperCase()) {
        await sb.from("lumu_telegram_utilisateurs").upsert({ tg_id: m.from.id, nom: nomTg(m.from) });
        return dire(chat.id, "✅ Votre compte Telegram est relié à Lumu.\n\nTransférez-moi des audios ou des vidéos : je les publie dans Lumu.\nAstuce : ajoutez-moi comme administrateur d'un canal Telegram pour importer automatiquement ses nouveaux contenus (réglages dans Lumu Admin › Telegram).");
      }
      imam = (await sb.from("lumu_imams_profils").select("nom").eq("tg_id", m.from?.id).maybeSingle()).data;
      const ok = imam || (await sb.from("lumu_telegram_utilisateurs").select("tg_id").eq("tg_id", m.from?.id).maybeSingle()).data;
      return dire(chat.id, imam ? `Bonjour ${imam.nom} ! Envoyez-moi vos audios et vidéos, je les publie dans Lumu à votre nom. Envoyez une photo pour l'image de votre compte.` : ok ? "Bonjour ! Transférez-moi des audios ou des vidéos, je les publie dans Lumu." : "Ce robot est réservé à l'équipe Lumu et aux imams. Envoyez le code reçu : /start CODE");
    }
    imam = (await sb.from("lumu_imams_profils").select("nom,langue,categorie").eq("tg_id", m.from?.id).maybeSingle()).data;
    const autorise = imam || (await sb.from("lumu_telegram_utilisateurs").select("tg_id").eq("tg_id", m.from?.id).maybeSingle()).data;
    if (!autorise) {
      if (/^\/r2\b/i.test(txt)) await tg("deleteMessage", { chat_id: chat.id, message_id: m.message_id }).catch(() => null);
      return dire(chat.id, "Ce robot est réservé à l'équipe Lumu et aux imams. Envoyez le code reçu : /start CODE");
    }
    if (/^\/r2\b/i.test(txt)) {
      if (imam) { await tg("deleteMessage", { chat_id: chat.id, message_id: m.message_id }).catch(() => null); return dire(chat.id, "Commande réservée à l'équipe Lumu."); }
      return cleR2(chat.id, m);
    }
    if (imam && Array.isArray(m.photo) && m.photo.length) return photoImam(chat.id, imam.nom, m.photo);
    if (!md) return;
  }
  if (!md) return;
  const origine = prive ? (m.forward_origin?.chat?.id ?? m.forward_from_chat?.id ?? null) : chat.id;
  if (!prive) await sb.from("lumu_telegram_canaux").upsert({ chat_id: chat.id, titre: chat.title || chat.username || String(chat.id), type: chat.type, vu: new Date().toISOString() }, { onConflict: "chat_id", ignoreDuplicates: false });
  let regle: any = null;
  /* Un imam relié publie toujours à son propre nom */
  if (imam) regle = { chat_id: 0, auteur: imam.nom, langue: imam.langue || null, categorie: imam.categorie || "Cours", modele: "{titre}", titre: null, imam: true };
  if (!regle && origine) regle = (await sb.from("lumu_telegram_canaux").select("*").eq("chat_id", origine).eq("actif", true).maybeSingle()).data;
  if (!regle && prive) regle = (await sb.from("lumu_telegram_canaux").select("*").eq("chat_id", 0).maybeSingle()).data;
  const row = { file_unique_id: md.f.file_unique_id, file_id: md.f.file_id, chat_id: prive ? (regle?.chat_id ?? 0) : chat.id, message_id: m.message_id, origine, nom: md.nom, legende: (m.caption || md.titre || "").slice(0, 500), mime: md.mime, taille: md.f.file_size || null, duree: md.duree || null, statut: "attente", par_tg: prive ? m.from?.id : null, auteur: imam ? imam.nom : null };
  const ins = await sb.from("lumu_telegram_imports").insert(row).select("*").single();
  if (ins.error) {
    if (prive && /duplicate|unique/i.test(ins.error.message)) {
      /* Fichier identique déjà reçu : on dit lequel, pour que l'envoyeur puisse vérifier */
      const ex = (await sb.from("lumu_telegram_imports").select("titre,auteur,statut,cree,contenu_id").eq("file_unique_id", md.f.file_unique_id).maybeSingle()).data;
      let t = ex?.titre || "", a = ex?.auteur || "";
      if (ex?.contenu_id) { const c = (await sb.from("yt_contenus").select("title,auteur").eq("id", ex.contenu_id).maybeSingle()).data; if (c) { t = c.title; a = c.auteur || a; } }
      const quand = ex?.cree ? new Date(ex.cree).toLocaleDateString("fr-FR", { timeZone: "Africa/Douala" }) : "";
      return dire(chat.id, `ℹ️ Ce fichier exact a déjà été reçu${quand ? " le " + quand : ""}${t ? " : « " + t + " »" : ""}${a ? " — " + a : ""}. Il n'est pas publié deux fois.`);
    }
    return;
  }
  const imp = { ...ins.data, titre_audio: md.titre };
  if (!regle) return;
  await importer(imp, regle, prive ? chat.id : undefined);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return J({});
  try {
    const u = new URL(req.url), action = u.searchParams.get("action");
    if (action) {
      SECRETS = null; const S = await secrets();
      let cleOk = false;
      const cle = req.headers.get("x-lumu-cle");
      if (cle) { const t = (await sb.from("lumu_secrets").select("v").eq("k", "traduction_cle").maybeSingle()).data; cleOk = !!t && t.v === cle; }
      if (!cleOk && !(await estAdmin(req))) return J({ erreur: "Réservé aux administrateurs" }, 403);
      if (!S.telegram_bot_token) return J({ erreur: "Clé du robot absente" }, 400);
      if (action === "installer") {
        const me = await tg("getMe", {}); if (!me.ok) return J({ erreur: "Clé refusée par Telegram : " + (me.description || "") }, 400);
        const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/lumu-telegram`;
        const w = await tg("setWebhook", { url, secret_token: S.telegram_secret, allowed_updates: ["message", "channel_post"], drop_pending_updates: false, max_connections: 10 });
        if (!w.ok) return J({ erreur: "Webhook : " + (w.description || "") }, 400);
        await sb.from("lumu_secrets").upsert({ k: "telegram_bot_nom", v: me.result.username });
        await tg("setMyCommands", { commands: [{ command: "start", description: "Relier mon compte (code reçu de Lumu)" }] });
        return J({ ok: true, bot: me.result.username });
      }
      if (action === "etat") { const w = await tg("getWebhookInfo", {}); return J({ ok: true, webhook: w.result }); }
      if (action === "attente") {
        const chat = Number(u.searchParams.get("chat"));
        const regle = (await sb.from("lumu_telegram_canaux").select("*").eq("chat_id", chat).maybeSingle()).data;
        if (!regle || !regle.actif) return J({ erreur: "Activez d'abord ce canal" }, 400);
        const { data } = await sb.from("lumu_telegram_imports").select("*").eq("chat_id", chat).in("statut", ["attente", "erreur"]).order("message_id").limit(15);
        let ok = 0; for (const imp of data || []) { await importer(imp, regle); ok++; }
        const reste = (await sb.from("lumu_telegram_imports").select("id", { count: "exact", head: true }).eq("chat_id", chat).eq("statut", "attente")).count || 0;
        return J({ ok: true, traites: ok, reste });
      }
      return J({ erreur: "action" }, 400);
    }
    let S = await secrets();
    const h = req.headers.get("x-telegram-bot-api-secret-token");
    if (h !== S.telegram_secret) { SECRETS = null; S = await secrets(); }
    if (!S.telegram_secret || h !== S.telegram_secret) return J({ erreur: "secret" }, 403);
    const up = await req.json();
    const m = up.channel_post || up.message;
    if (m) {
      const p = message(m).catch((e) => console.error(e));
      // @ts-ignore EdgeRuntime existe sur Supabase
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p); else await p;
    }
    return J({ ok: true });
  } catch (e) { return J({ erreur: String(e) }, 500); }
});
