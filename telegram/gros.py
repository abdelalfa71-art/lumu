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

async def main():
    # Plusieurs passages tant qu'il reste des fichiers et qu'on a le temps (limite du robot : 3 h)
    while time.time() - T0 < 150 * 60:
        fait = await passage()
        if not fait: break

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
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", src, "-vn", "-map_metadata", "-1", "-ac", "1", "-ar", "32000", "-c:a", "libmp3lame", "-b:a", "48k", "out.mp3"], check=True)
                duree = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", "out.mp3"]).decode().strip() or 0)
                if duree < 1: raise Exception("conversion vide")
                s = appel({"a": "signer", "id": i["id"]})
                data = open("out.mp3", "rb").read()
                url = s["url"] if s["url"].startswith("http") else "https://edzzikmtxeslhvowbnix.supabase.co/storage/v1" + s["url"]
                req = urllib.request.Request(url, data=data, method="PUT", headers={"content-type": "audio/mpeg", "x-upsert": "true"})
                urllib.request.urlopen(req, timeout=300).read()
                appel({"a": "finaliser", "id": i["id"], "path": s["path"], "taille": len(data), "duree": duree})
                ok += 1; print(f"ok {i['titre'] or i['nom']} {round((i['taille'] or 0)/1048576,1)} Mo -> {round(len(data)/1048576,1)} Mo")
                os.remove(src)
            except Exception as e:
                ko += 1; print("ÉCHEC", i["id"], e)
                try: appel({"a": "echec", "id": i["id"], "detail": str(e)})
                except Exception: pass
    print(f"::notice::Passage terminé : {ok} importés, {ko} échecs")
    return ok

asyncio.run(main())
