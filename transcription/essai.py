# Essai de transcription : quelques minutes de 4 audios, plusieurs moteurs, pour juger la qualité avant de lancer quoi que ce soit.
import os, subprocess, time, urllib.request, json, sys
BASE = "https://edzzikmtxeslhvowbnix.supabase.co/storage/v1/object/public/yt-media/"
ECH = [
  ("Goni - Question réponse (foulfouldé ?)", "telegram/0/5a2bc951-0099-4392-8c39-1e3722165c82-l.mp3"),
  ("Dr Moussa Souleymane - fête des mères", "telegram/0/9e7c0582-065a-4e20-82df-b403d790a9fd.amr"),
  ("Goni - Al Insan en français", "06ddfc35-f923-48d1-8855-4426eefe1661/a26a665c-a417-4acd-9cbb-bcd041c98876.mp3"),
  ("Modibbo BAbba Déwa - Risala vol 06", "06ddfc35-f923-48d1-8855-4426eefe1661/79ba4508-b91d-4c0a-83a7-0bd4c8bd267e.mp3"),
]
os.makedirs("ech", exist_ok=True)
fichiers = []
for i, (nom, chemin) in enumerate(ECH):
    src = f"ech/{i}.src"; wav = f"ech/{i}.wav"
    urllib.request.urlretrieve(BASE + chemin, src)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-t", "90", "-ac", "1", "-ar", "16000", wav], check=True)
    fichiers.append((nom, wav))
out = []
def note(t):
    print(t, flush=True); out.append(t)

from faster_whisper import WhisperModel
for taille in ["small", "large-v3"]:
    m = WhisperModel(taille, device="cpu", compute_type="int8")
    for nom, wav in fichiers:
        import soundfile as _sf; _a, _ = _sf.read(wav, dtype="float32"); t0 = time.time(); seg, info = m.transcribe(_a, beam_size=1, vad_filter=True)
        txt = " ".join(s.text.strip() for s in seg)
        note(f"\n### WHISPER {taille} | {nom} | langue détectée {info.language} ({info.language_probability:.2f}) | {time.time()-t0:.0f}s pour 90s\n{txt[:900]}")

import torch, soundfile as sf
from transformers import Wav2Vec2ForCTC, AutoProcessor
proc = AutoProcessor.from_pretrained("facebook/mms-1b-all"); mod = Wav2Vec2ForCTC.from_pretrained("facebook/mms-1b-all")
for lg in ["fub", "fuv", "ful", "ffm", "hau"]:
    try:
        proc.tokenizer.set_target_lang(lg); mod.load_adapter(lg)
    except Exception as e:
        note(f"\n### MMS {lg} : indisponible ({str(e)[:120]})"); continue
    for nom, wav in fichiers[:2]:
        a, sr = sf.read(wav); t0 = time.time()
        txt = []
        for k in range(0, len(a), sr * 30):
            inp = proc(a[k:k + sr * 30], sampling_rate=sr, return_tensors="pt")
            with torch.no_grad(): lo = mod(**inp).logits
            txt.append(proc.decode(torch.argmax(lo, dim=-1)[0]))
        note(f"\n### MMS {lg} | {nom} | {time.time()-t0:.0f}s pour 90s\n{' '.join(txt)[:900]}")
open("resultat.md", "w").write("\n".join(out))
