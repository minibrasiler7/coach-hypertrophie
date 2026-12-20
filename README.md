# Coach Hypertrophie

Application web de musculation pour la prise de masse. Elle tient dans une seule page et s'utilise sur le téléphone, à la salle.

**Ouvrir l'application :** https://minibrasiler7.github.io/coach-hypertrophie/

## Sur iPhone

1. Ouvre l'adresse ci-dessus dans Safari.
2. Touche le bouton Partager, puis « Sur l'écran d'accueil ».
3. Lance l'application depuis son icône. Elle s'ouvre en plein écran et fonctionne sans réseau.

**Musique et voix du coach.** Lance d'abord ta musique (Apple Music, YouTube dans un autre navigateur…), puis ouvre
l'application **depuis son icône**. La voix se superpose alors à la musique. Dans un onglet Safari, l'iPhone coupe la
musique des autres applications dès qu'une page produit du son : le coach y reste muet par défaut.
Le mode silencieux de l'iPhone coupe la voix du coach.

## Ce qu'elle fait

- **Séance du jour.** Rotation de séances selon le nombre d'entraînements par semaine (2 à 6).
- **Charge conseillée, série par série.** Chaque série est comparée à la même série de la dernière séance.
  Au plus une répétition de plus par série et par séance, seulement si la chance estimée atteint un seuil
  (prudent 70 %, normal 60 %, ambitieux 45 %). Sinon, on confirme d'abord le même nombre. La chance vient des
  4 dernières séances, de la réserve notée et des séries du jour. Elle se recale sur les résultats réels.
  La charge monte d'un seul cran, après le haut de la fourchette atteint deux séances de suite. Le 1RM estimé visé
  ne dépasse jamais la dernière séance de plus de 3 %. La première série, plus légère, sert d'approche.
- **Haltères.** Pas de 2,5 kg. Jamais au-dessus du plus lourd de la salle (37,5 kg par défaut, réglable).
  Au maximum et au-dessus de la fourchette, la version à la barre prend le relais, avec une charge estimée.
- **Machine absente.** L'exercice est remplacé et n'est plus proposé.
- **Machine occupée.** L'exercice suivant passe devant, puis l'application revient sur le premier.
- **Douleur.** Les exercices qui chargent l'articulation sont remplacés, allégés ou écartés.
- **Modèle.** Deux photos (départ, arrivée), trois consignes et deux conseils par exercice. 88 exercices.
- **Coach vocal.** Voix de synthèse enregistrée, trois timbres au choix, ton de sergent instructeur. Signal de reprise,
  un conseil sur l'exercice à chaque série, un encouragement pendant l'effort, un mot sur l'objectif.
  Il ne lit pas les chiffres : ils sont à l'écran.
- **Rapport.** Durée, séries, kilos soulevés, progrès par exercice et série par série, records, volume de la semaine.

L'onglet « Science » de l'application liste les études qui fondent chaque règle.

## Tes données

Les séances sont enregistrées dans le navigateur du téléphone. Elles ne sont jamais envoyées dans ce dépôt.
Dans Réglages, « Copier mes données » donne une copie de sauvegarde. « Importer des données » la recharge.

## Modifier l'application

```
src/data.js        exercices, séances types, phrases du coach, sources scientifiques
src/logic.js       choix des exercices, charge conseillée, volume, rapport
src/ui.js          écrans, voix, minuteur, sauvegarde
src/style.css      mise en forme
src/index.tpl.html gabarit de la page
sw.js              fonctionnement hors connexion
img/               une image par exercice (deux photos côte à côte)
snd/v3/f, m, g     voix du coach, un dossier par timbre : un fichier MP3 par exercice, plus coach.mp3 et index.json
tools/             fabrication de la voix
```

La page servie est `index.html`. Elle est produite à partir de `src/` :

```
node build.js
```

Après un changement de `src/`, relance cette commande, puis pousse `index.html` avec le reste.
Sur le téléphone, la nouvelle version se charge à l'ouverture, avec du réseau. Si l'ancienne s'affiche encore, ferme
l'application et rouvre-la. La date de la version est écrite en bas de Réglages.

### Tests

```
node test/logic.test.js                 # calculs : charge, douleur, rotation, rapport
python3 -m http.server 8766             # dans un autre terminal
node test/e2e.js http://localhost:8766/index.html shots     # séance complète (Playwright)
node test/e2e2.js http://localhost:8766/index.html          # minuteur, réglages, export
node test/offline.js http://localhost:8766/                 # hors connexion : page, photos, voix
node test/voice.js http://localhost:8766/index.html         # chaque phrase de chaque voix se décode
```

### Refaire les images

Les photos viennent de [Free Exercise DB](https://github.com/yuhonas/free-exercise-db) (domaine public).
`node build-img.js <dossier exercises de Free Exercise DB> img` les recadre et les assemble (nécessite `sharp`).

### Refaire la voix du coach

Les phrases sont dans `src/data.js` : `COACH` pour les phrases communes, puis le nom, deux consignes et deux conseils
(`TIPS`) pour chaque exercice. Elles sont enregistrées avec [Supertonic 3](https://github.com/supertone-inc/supertonic),
une synthèse vocale qui tourne sur l'ordinateur. Chaque phrase est générée jusqu'à trois fois ; la reconnaissance
vocale Whisper choisit la version la mieux comprise.

```
node tools/voice-texts.js > textes.json
python3 tools/make-voice.py textes.json f snd/v3 --asr <dossier sherpa-onnx-whisper-small>
python3 tools/make-voice.py textes.json m snd/v3 --asr <dossier sherpa-onnx-whisper-small>
python3 tools/make-voice.py textes.json g snd/v3 --asr <dossier sherpa-onnx-whisper-small>
```

Lance les voix l'une après l'autre, pas en même temps. Compte environ 30 minutes par voix sur 2 processeurs.
L'en-tête de `tools/make-voice.py` liste les dépendances.

Si les phrases changent, change aussi le dossier (`snd/v4`, variable `VOX` dans `src/ui.js`) et le nom de la copie
locale (`CACHE` dans `src/ui.js` et dans `sw.js`). Sinon le téléphone garde l'ancienne voix.

Timbres : `f` = style F4, `m` = style M1, `g` = style M2. Les poids du modèle sont sous licence OpenRAIL-M.
Elle demande de signaler que la voix est produite par une machine : c'est écrit dans Réglages.

## Avertissement

Cette application donne des repères d'entraînement pour des adultes en bonne santé. Elle ne remplace pas un avis médical.
