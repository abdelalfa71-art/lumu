# Fabrique app/src/radio/assets/index.html à partir de gabarit.html et du moteur RADIO de Lumu
# (même grille, mêmes émissions que la radio de l'application Lumu). Lancer : python3 app/src/radio/fabriquer.py
import re, pathlib
ici = pathlib.Path(__file__).parent
lumu = (ici.parent / "app/assets/index.html").read_text()
g = (ici / "gabarit.html").read_text()
radio = re.search(r"^const RADIO = \{.*?^\};", lumu, re.S | re.M).group(0)
anon = re.search(r'^const SUPABASE_ANON_KEY = .*$', lumu, re.M).group(0)
noms = re.search(r'^  NOMS: "Al-Fatiha.*$', lumu, re.M).group(0).rstrip(",")
motif = re.search(r'background-image: url\("data:image/svg\+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'56\'[^;]*', lumu).group(0)
ancien = (ici / "assets/index.html").read_text() if (ici / "assets/index.html").exists() else ""
v = int(re.search(r"lumu-radio-v(\d+)", ancien).group(1)) if "lumu-radio-v" in ancien else 0
out = g.replace("__RADIO__", radio).replace("__ANON__", anon).replace("__NOMS__", noms).replace("__MOTIF__", motif)
if out.replace("lumu-radio-v1", "") != re.sub(r"lumu-radio-v\d+", "", ancien): v += 1
out = out.replace("lumu-radio-v1", "lumu-radio-v%d" % max(v, 1))
(ici / "assets/index.html").write_text(out)
print("lumu-radio-v%d" % max(v, 1), len(out))
