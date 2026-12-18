# Reconnaissance de l'imam par la voix (empreinte vocale ECAPA, SpeechBrain).
# 1) Empreinte de chaque imam connu : moyenne de 2 passages de 20 s sur 10 de ses audios.
# 2) Chaque audio sans imam : 2 passages comparés à chaque imam ; on garde le meilleur et le second (score cosinus).
import os, json, subprocess, urllib.request
import numpy as np, soundfile as sf, torch
from speechbrain.inference.speaker import EncoderClassifier

FN = "https://edzzikmtxeslhvowbnix.supabase.co/functions/v1/lumu-voix"
def jeton():
    u = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=lumu-voix"
    r = urllib.request.Request(u, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    return json.load(urllib.request.urlopen(r))["value"]
def appel(corps):
    r = urllib.request.Request(FN, data=json.dumps(corps).encode(), headers={"content-type": "application/json", "authorization": "Bearer " + jeton()})
    return json.load(urllib.request.urlopen(r, timeout=300))

enc = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb", savedir="modele-voix", run_opts={"device": "cpu"})
def empreinte(url, duree):
    vs = []
    d = duree or 600
    for f in (0.3, 0.6):
        try:
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(int(d * f)), "-t", "20", "-i", url, "-ac", "1", "-ar", "16000", "c.wav"], check=True, timeout=180)
            a, _ = sf.read("c.wav", dtype="float32")
            if len(a) < 16000 * 8: continue
            e = enc.encode_batch(torch.tensor(a).unsqueeze(0)).squeeze().numpy()
            vs.append(e / np.linalg.norm(e))
        except Exception as ex:
            print("  passage raté:", ex, flush=True)
    return vs

plan = appel({"a": "plan"})
refs = {}
for imam, urls in plan["refs"].items():
    vs = []
    for u in urls: vs += empreinte(u, None)
    if len(vs) >= 4:
        m = np.mean(vs, axis=0); refs[imam] = m / np.linalg.norm(m)
    print("réf", imam, len(vs), flush=True)
noms = list(refs); M = np.stack([refs[n] for n in noms])
lignes = []
for i, c in enumerate(plan["inconnus"]):
    vs = empreinte(c["url"], c.get("duree"))
    if not vs:
        lignes.append({"id": c["id"]}); continue
    s = np.mean([M @ v for v in vs], axis=0)
    o = np.argsort(-s)
    lignes.append({"id": c["id"], "imam": noms[o[0]], "score": round(float(s[o[0]]), 3), "second": noms[o[1]], "score2": round(float(s[o[1]]), 3)})
    print(f"[{i+1}/{len(plan['inconnus'])}] {c['titre'][:40]} -> {noms[o[0]]} {s[o[0]]:.2f} / {noms[o[1]]} {s[o[1]]:.2f}", flush=True)
    if len(lignes) >= 50: appel({"a": "enregistrer", "lignes": lignes}); lignes = []
if lignes: appel({"a": "enregistrer", "lignes": lignes})
print("fini", flush=True)
