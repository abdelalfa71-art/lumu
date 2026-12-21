# Transcription des audios de Lumu, pour pouvoir chercher un mot et aller au moment exact où il est prononcé.
# Foulfouldé (et audios sans langue indiquée) : MMS de Meta (langue « ful ») ; français, haoussa, arabe, anglais : Whisper.
# Lancé par .github/workflows/transcription.yml (plusieurs robots en parallèle, chacun environ 5 h 30).
import json, os, subprocess, sys, time, unicodedata, urllib.request
FN = "https://edzzikmtxeslhvowbnix.supabase.co/functions/v1/lumu-transcription"
ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkenppa210eGVzbGh2b3dibml4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNjE0MDIsImV4cCI6MjA5OTgzNzQwMn0.i5k6gzYSAaNQyp33LNo0pRCdH0cQuXkTiHx7DqFK6uQ"
T0, DUREE_MAX = time.time(), float(os.environ.get("DUREE_MAX", "19800"))

def jeton():
    u = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=lumu-transcription"
    r = urllib.request.Request(u, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    return json.load(urllib.request.urlopen(r))["value"]

def appel(corps, essais=3):
    for k in range(essais):
        try:
            r = urllib.request.Request(FN, data=json.dumps(corps).encode(), method="POST", headers={"content-type": "application/json", "authorization": "Bearer " + jeton(), "apikey": ANON})
            return json.load(urllib.request.urlopen(r, timeout=120))
        except Exception as e:
            if k == essais - 1: raise
            time.sleep(5 * (k + 1))

# Même normalisation que la recherche dans l'application et dans la base
A = "àâäáãåçéèêëíìîïñóòôöõúùûüýÿɓɗŋƴÀÂÄÁÇÉÈÊËÍÎÏÑÓÔÖÚÙÛÜÝƁƊŊƳ"
B = "aaaaaaceeeeiiiinooooouuuuyybdnyaaaaceeeeiiinooouuuuybdny"
TABLE = {ord(a): b for a, b in zip(A, B)}
TABLE.update({ord("'"): None, ord("’"): None})
def norm(t): return t.translate(TABLE).lower()

import torch, soundfile as sf
torch.set_num_threads(os.cpu_count() or 4)
WH, MMS = {}, None

def whisper(chemin, langue):
    from faster_whisper import WhisperModel
    if "m" not in WH: WH["m"] = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    a, _ = sf.read(chemin, dtype="float32")
    segs, info = WH["m"].transcribe(a, language=langue, beam_size=1, vad_filter=True, condition_on_previous_text=False)
    return [[round(s.start, 1), s.text.strip()] for s in segs if s.text.strip()], "whisper-small"

def mms(chemin):
    global MMS
    from transformers import Wav2Vec2ForCTC, AutoProcessor
    if MMS is None:
        p = AutoProcessor.from_pretrained("facebook/mms-1b-all"); m = Wav2Vec2ForCTC.from_pretrained("facebook/mms-1b-all")
        p.tokenizer.set_target_lang("ful"); m.load_adapter("ful"); m.eval(); MMS = (p, m)
    p, m = MMS; out, t = [], 0.0
    for bloc in sf.blocks(chemin, blocksize=16000 * 20, dtype="float32"):
        if len(bloc) > 1600 and float(abs(bloc).mean()) > 0.003:
            with torch.inference_mode():
                lo = m(**p(bloc, sampling_rate=16000, return_tensors="pt")).logits
            txt = p.decode(torch.argmax(lo, dim=-1)[0]).strip()
            if txt: out.append([round(t, 1), txt])
        t += len(bloc) / 16000
    return out, "mms-1b-ful"

fait = 0
while time.time() - T0 < DUREE_MAX:
    lot = appel({"a": "prendre", "n": 3}).get("liste") or []
    if not lot: print("Plus rien à transcrire."); break
    for c in lot:
        if time.time() - T0 > DUREE_MAX + 1200: break
        src, wav = "/tmp/src.bin", "/tmp/a.wav"
        try:
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-A", "Lumu-transcription/1.0", "-o", src, c["url"]], check=True, timeout=900)
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], check=True, timeout=1800)
            lg = (c.get("langue") or "ff").lower()
            if lg in ("fr", "en", "ar", "ha", "ur", "tr", "sw", "es", "de", "pt", "ru", "id", "fa", "hi", "bn"): segs, moteur = whisper(wav, lg)
            else: segs, moteur = mms(wav)
            r = appel({"a": "enregistrer", "id": c["id"], "langue": lg, "moteur": moteur, "segments": segs, "texte_norm": norm(" ".join(s[1] for s in segs))})
            fait += 1
            print(f"✓ {c['id']} {lg} {moteur} {len(segs)} segments · {c.get('duree')}s · total {fait} · {int(time.time()-T0)}s", flush=True)
        except Exception as e:
            print("✗", c.get("id"), e, flush=True)
            try: appel({"a": "echec", "id": c["id"], "detail": str(e)[:60]})
            except Exception: pass
print("Terminé :", fait, "audios")
