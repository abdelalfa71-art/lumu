"""Classe les vidéos listées (titres seulement) par imam et par langue -> yt/nouveautes.json.
Lumu les intègre ensuite avec le lecteur officiel YouTube (aucune vidéo téléchargée)."""
import json, re, os, glob
M = [(r'midjiyawa', 'Cheikh Moussa Midjiyawa'), (r'goy\s*goy', 'Imam Bouba Goygoy'), (r'ali\s*d[eé]wa', 'Cheikh Mouhammed Ali Dewa'),
     (r'bab?ba\s*d[eé]wa', 'Baba Déwa'), (r'baba\s*tang?ko|mal(a)?am\s*baba\b', 'Malam Baba Tanko'), (r'aboubakar\s*oumar', 'Aboubakar Oumar'),
     (r'sa[iï]dou\s*ba[uo]?[wu]?o?u?r|imam\s*sa[iï]dou', 'Imam Saidou Baourou'), (r'hamadama\s*issa|issa\s*hamadama|imam\s*hamadama', 'Imam Issa Hamadama'),
     (r'moussa\s*soul[ae]?[iy]?m', 'Dr Moussa Souleymane'), (r'mah?(m)?ou?d\s*ali\b|mahmoud\s*ali', 'Cheikh Mahmoud Ali'),
     (r'mah?mo?u?d\s*goni', 'Oustaz Mahmoud Goni'), (r'iya\s*hambouye|modibb?o\s*iya\b', 'Modibbo Iya Hambouye'), (r'souaibou', 'Modibbo Souaibou'),
     (r'hamadi[ck]ou?', 'Modibbo Hamadikou'), (r'ma[iy]gaga|meiganga', 'Dr Hamidou Meiganga'), (r'\bhayatou\b', 'Dr Hayatou'),
     (r'hamadjam|hamandjam', 'Mal Hamadjam Maroua'), (r'moubarak', 'Moddibbo Moubarak Guider'),
     (r'mala\s*moussa\s*garoua', 'Mala Moussa Garoua'), (r'moussa\s*al[\s_-]*dja?[iy]i', 'Cheikh Moussa Al-Djayi Garoua'), (r'oumar\s*sahit', 'Imam Oumar Sahit'),
     (r'bayero', 'Moddibbo Bayero'), (r'ahmadou\s*modibb?o\s*garoua', 'Ahmadou Modibo Garoua'), (r'oumarou\s*garoua', 'Oustaz Oumarou Garoua'),
     (r'abdallah\s*ous?man', 'Oustaz Abdallah Ousman'), (r'\b(?:o?ustaz|ustas|oustas)\s*hamid\b', 'Dr Hamidou Meiganga')]
EXC = re.compile(r'umdat|biya|pr[ée]sident|abdoul\s*madjid', re.I)
CH = {'muh_awwal': ('Muhammad Awwal', None, 'ff'), 'allahwallu': ('Allah Wallu islamTV', None, 'ff'),
      'daroulsalafiya': ('daroul salafiya Cameroun', None, 'ff'), 'sawtoulhaqq': ('Sawtoul HAQQ', None, 'ff'),
      'wazoufulfulde': ('WAZOU FULFULDE', None, 'ff'), 'abdoulhamid': ('Oustaz Abdoul Hamid Official', 'Oustaz Abdoul Hamid', 'fr')}
rows = []
for k, (nom, fixe, lg) in CH.items():
    f = f'yt/{k}-videos.json'
    if not os.path.exists(f): continue
    for x in (json.load(open(f)).get('entries') or []):
        t = (x.get('title') or '').strip(); i = x.get('id')
        if not i or not t or EXC.search(t): continue
        a = fixe or next((n for p, n in M if re.search(p, t, re.I)), None)
        if not a: continue
        tt = re.sub(r'[\U0001F1E6-\U0001F1FF]', '', t); tt = re.sub(r'^\s*#\s*', '', tt); tt = re.sub(r'\s*#', ' ', tt); tt = re.sub(r'\s+', ' ', tt).strip()[:200]
        d = x.get('duration'); d = int(d) if d else None
        rows.append(dict(e=i, t=tt, a=a, l='ha' if re.search(r'\bhausa\b', t, re.I) else lg, d=d, c='Rappel' if (d and d < 600) else 'Cours', s=nom + ' (YouTube)'))
json.dump(rows, open('yt/nouveautes.json', 'w'), ensure_ascii=False)
print(len(rows), "vidéos classées")
