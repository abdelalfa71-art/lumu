# Détecte la langue des audios sans langue : 3 passages de 30 s (à 20 %, 50 % et 80 % de l'audio) écoutés par Whisper.
# La langue n'est retenue (côté serveur) que si les 3 passages s'accordent avec certitude ; sinon l'audio reste en foulfouldé.
import os, json, subprocess, urllib.request, sys
import soundfile as sf
from faster_whisper import WhisperModel

FN = "https://edzzikmtxeslhvowbnix.supabase.co/functions/v1/lumu-langue"
def jeton():
    u = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=lumu-langue"
    r = urllib.request.Request(u, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    return json.load(urllib.request.urlopen(r))["value"]
def appel(corps):
    r = urllib.request.Request(FN, data=json.dumps(corps).encode(), headers={"content-type": "application/json", "authorization": "Bearer " + jeton()})
    return json.load(urllib.request.urlopen(r, timeout=120))

ROBOT, ROBOTS = int(os.environ.get("ROBOT", "0")), int(os.environ.get("ROBOTS", "1"))
liste = [c for c in appel({"a": "liste"})["liste"] if int(c["id"].replace("-", "")[:8], 16) % ROBOTS == ROBOT]
print(len(liste), "audios", flush=True)
m = WhisperModel("small", device="cpu", compute_type="int8")
for i, c in enumerate(liste):
    try:
        d = c.get("duree") or 0
        poses = [max(0, d * f - 15) for f in (0.2, 0.5, 0.8)] if d > 120 else [0]
        passages = []
        for p in poses:
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(int(p)), "-t", "30", "-i", c["url"], "-ac", "1", "-ar", "16000", "x.wav"], check=True, timeout=180)
            a, _ = sf.read("x.wav", dtype="float32")
            if len(a) < 16000 * 5: continue
            _, info = m.transcribe(a, language=None, beam_size=1, without_timestamps=True)
            passages.append({"l": info.language, "p": round(float(info.language_probability), 3)})
        r = appel({"a": "enregistrer", "id": c["id"], "passages": passages})
        print(f"[{i+1}/{len(liste)}] {c['id']} {passages} -> {r.get('langue')}", flush=True)
    except Exception as e:
        print(f"[{i+1}/{len(liste)}] erreur {c['id']}: {e}", flush=True)
