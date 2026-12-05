# Gros fichiers Telegram (> 20 Mo) : téléchargés par le protocole complet de Telegram (MTProto, avec le robot Lumu),
# allégés en MP3 48 kbit/s mono, puis déposés dans Lumu. Lancé par .github/workflows/telegram-gros.yml.
import asyncio, json, os, subprocess, sys, urllib.request

FN = "https://edzzikmtxeslhvowbnix.supabase.co/functions/v1/lumu-telegram-gros"
ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkenppa210eGVzbGh2b3dibml4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNjE0MDIsImV4cCI6MjA5OTgzNzQwMn0.i5k6gzYSAaNQyp33LNo0pRCdH0cQuXkTiHx7DqFK6uQ"

def jeton():
    u = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=lumu-telegram-gros"
    r = urllib.request.Request(u, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    return json.load(urllib.request.urlopen(r))["value"]

def appel(corps):
    r = urllib.request.Request(FN, data=json.dumps(corps).encode(), method="POST", headers={"content-type": "application/json", "authorization": "Bearer " + jeton(), "apikey": ANON})
    return json.load(urllib.request.urlopen(r, timeout=120))

import time
T0 = time.time()

def leger240(src, dst):
    # Version légère : 240p, environ 150 kbit/s en tout, démarre vite sur les petits réseaux
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", src, "-map_metadata", "-1", "-vf", "scale=-2:'min(240,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-maxrate", "160k", "-bufsize", "320k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "40k", "-ac", "1", "-movflags", "+faststart", dst], check=True)

def versions_legeres():
    # Vidéos déjà publiées sans version légère
    n = 0
    while time.time() - T0 < 160 * 60:
        l = appel({"a": "videos", "n": 10}).get("liste") or []
        if not l: break
        for c in l:
            if time.time() - T0 > 165 * 60: return
            try:
                urllib.request.urlretrieve(c["url"], "src.mp4")
                leger240("src.mp4", "leger.mp4")
                s = appel({"a": "signer_leger", "id": c["id"]})
                url = s["url"] if s["url"].startswith("http") else "https://edzzikmtxeslhvowbnix.supabase.co/storage/v1" + s["url"]
                urllib.request.urlopen(urllib.request.Request(url, data=open("leger.mp4", "rb").read(), method="PUT", headers={"content-type": "video/mp4", "x-upsert": "true"}), timeout=600).read()
                appel({"a": "leger", "id": c["id"], "path": s["path"]}); n += 1
                print("légère ok", c["id"], round(os.path.getsize("leger.mp4") / 1048576, 1), "Mo")
            except Exception as e:
                print("légère ÉCHEC", c["id"], e)
                try: appel({"a": "leger_echec", "id": c["id"]})
                except Exception: pass
    print(f"::notice::{n} versions légères créées")

async def main():
    # Plusieurs passages tant qu'il reste des fichiers et qu'on a le temps (limite du robot : 3 h)
    while time.time() - T0 < 150 * 60:
        fait = await passage()
        if not fait: break
    versions_legeres()

async def passage():
    d = appel({"a": "liste", "n": int(os.environ.get("N", "60"))})
    liste, cles = d.get("liste") or [], d.get("cles")
    if not cles: print("::notice::Clés API Telegram absentes (Lumu Admin › Telegram) : rien à faire"); return 0
    if not liste: print("Aucun gros fichier en attente"); return 0
    print(len(liste), "gros fichiers à importer")
    from pyrogram import Client
    ok = ko = 0
    async with Client("lumu", api_id=cles["api_id"], api_hash=cles["api_hash"], bot_token=cles["token"], in_memory=True, no_updates=True) as app:
        for i in liste:
            if time.time() - T0 > 165 * 60: break
            try:
                src = await app.download_media(i["file_id"], file_name="in.bin")
                video = str(i.get("mime") or "").startswith("video/")
                if video:
                    # Vidéo : H.264 480p (léger pour les petits réseaux), lecture immédiate (faststart) + affiche
                    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", src, "-map_metadata", "-1", "-vf", "scale=-2:'min(480,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-movflags", "+faststart", "out.mp4"], check=True)
                    sortie, mime = "out.mp4", "video/mp4"
                    dims = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", sortie]).decode().strip().split(",")
                    ratio = "9:16" if len(dims) == 2 and int(dims[1]) > int(dims[0]) else "16:9"
                else:
                    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", src, "-vn", "-map_metadata", "-1", "-ac", "1", "-ar", "32000", "-c:a", "libmp3lame", "-b:a", "48k", "out.mp3"], check=True)
                    sortie, mime, ratio = "out.mp3", "audio/mpeg", None
                duree = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", sortie]).decode().strip() or 0)
                if duree < 1: raise Exception("conversion vide")
                def deposer(fichier, ext, typ, leger=False):
                    s = appel({"a": "signer", "id": i["id"], "ext": ext, "leger": leger})
                    data = open(fichier, "rb").read()
                    url = s["url"] if s["url"].startswith("http") else "https://edzzikmtxeslhvowbnix.supabase.co/storage/v1" + s["url"]
                    urllib.request.urlopen(urllib.request.Request(url, data=data, method="PUT", headers={"content-type": typ, "x-upsert": "true"}), timeout=600).read()
                    return s["path"], len(data)
                path, taille = deposer(sortie, "mp4" if video else "mp3", mime)
                cover = leger = None
                if video:
                    try:
                        leger240(sortie, "leger.mp4")
                        leger, _ = deposer("leger.mp4", "mp4", "video/mp4", True)
                    except Exception as e: print("version légère impossible", e)
                    try:
                        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(min(5, duree / 3)), "-i", sortie, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", "cover.jpg"], check=True)
                        cover, _ = deposer("cover.jpg", "jpg", "image/jpeg")
                    except Exception as e: print("affiche impossible", e)
                appel({"a": "finaliser", "id": i["id"], "path": path, "taille": taille, "duree": duree, "type": "video" if video else "audio", "mime": mime, "cover": cover, "ratio": ratio, "leger": leger})
                ok += 1; print(f"ok {i['titre'] or i['nom']} {round((i['taille'] or 0)/1048576,1)} Mo -> {round(taille/1048576,1)} Mo")
                os.remove(src)
                for f in ("out.mp3", "out.mp4", "cover.jpg", "leger.mp4"):
                    if os.path.exists(f): os.remove(f)
            except Exception as e:
                ko += 1; print("ÉCHEC", i["id"], e)
                try: appel({"a": "echec", "id": i["id"], "detail": str(e)})
                except Exception: pass
    print(f"::notice::Passage terminé : {ok} importés, {ko} échecs")
    return ok

asyncio.run(main())
