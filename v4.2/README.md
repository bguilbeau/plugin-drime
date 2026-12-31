# DRIME Player 4.2

Le même composant sert sur [drime.co/player](https://drime.co/player) et dans une page HTML. Il contient son interface, ses styles et son moteur de lecture. Il n’exige aucune dépendance côté navigateur.

## Intégration dans une page

Chargez le script une fois et ajoutez autant de lecteurs que nécessaire.

```html
<script defer src="https://drime.co/assets/player/4.2/drime-player.js"></script>

<drime-player src="/videos/demo.zdrime" lg="fr"></drime-player>
<drime-player src="/videos/film.mp4" poster="/videos/affiche.jpg"></drime-player>
<drime-player src="/audio/extrait.mp3"></drime-player>
```

Remplacez les chemins par vos fichiers. Pour héberger vous-même le lecteur, copiez simplement [drime-player.js](./drime-player.js) sur votre serveur et adaptez la source du script. Les styles et les commandes de chaque lecteur sont isolés dans son Shadow DOM. L’élément occupe la largeur disponible, au format 16/9 par défaut. Vous pouvez ajuster sa largeur ou son ratio en CSS.

```css
drime-player {
  max-width: 960px;
  margin-inline: auto;
}
drime-player.portrait {
  aspect-ratio: 9 / 16;
}
```

| Attribut | Effet |
| --- | --- |
| `src` | URL absolue ou relative à la page. Sans source, le lecteur propose d’ouvrir un fichier, un dossier ou un lien. |
| `lg` | Langue initiale d’un projet DRIME. À défaut, le lecteur utilise la langue principale ou la première version disponible. |
| `poster` | URL de l’affiche d’une vidéo classique. |
| `type` | Utilisez par exemple `video/mp4`, `audio/mpeg` ou `audio/webm` pour un média sans extension. |
| `muted`, `autoplay`, `loop` | Attributs booléens. Pour un démarrage automatique, associez `autoplay` à `muted`. Le navigateur peut demander une action de l’utilisateur. |

Pour une page dédiée, utilisez `<drime-player page></drime-player>`. Ce mode occupe la fenêtre, gère les raccourcis et les dépôts de fichiers au niveau du document et lit les paramètres `src`, `lg` ou `lang`. Pour partager un lien, encodez l’URL complète, y compris les paramètres de la source.

```js
const url = new URL('https://drime.co/player')
url.searchParams.set('src', 'https://exemple.fr/videos/demo.drime')
url.searchParams.set('lg', 'en')
console.log(url.href)
```

## Piloter un lecteur

```js
await customElements.whenDefined('drime-player')
const player = document.querySelector('drime-player')
player.addEventListener('loadedmetadata', () => {
  console.log(player.duration, player.languages)
})
player.addEventListener('error', event => console.warn(event.detail.message))
player.src = '/videos/visite.drime'
```

- Appelez `play()` lors d’une action utilisateur et `pause()` pour suspendre la lecture. Utilisez `paused` pour lire l’état.
- Modifiez `currentTime` en secondes, `volume` entre 0 et 1, `muted` ou `language` avec un code de `languages`.
- Une modification de `src` charge la nouvelle source. Utilisez `load()` pour la recharger ou `open(file)` avec un objet navigateur `File`.
- Écoutez directement sur le composant les événements `loadedmetadata`, `play`, `pause`, `timeupdate`, `seeked`, `ended`, `volumechange`, `languagechange` et `error`. Pour un film, attendez `loadedmetadata` avant un déplacement dans la vidéo.

## Sources et hébergement

- **.drime** — Hébergez le fichier avec son arborescence de médias. Les chemins relatifs partent du dossier du fichier après redirection. En local, déposez le dossier complet ou choisissez « Ouvrir un dossier » si le navigateur le permet. Un fichier seul suffit si tous ses médias sont en ligne.
- **.zdrime** — L’archive doit contenir un seul .drime et ses médias. Les archives ZIP standard, sans chiffrement, stockées ou compressées par DEFLATE sont prises en charge. La lecture commence après téléchargement de l’archive. Limites de 1 Gio pour l’archive et le contenu décompressé, 20 000 entrées et 12 Mio pour le document .drime. La mémoire disponible sur mobile peut imposer une limite plus basse.
- **Audio seul** — Un MP3 ou un WebM audio affiche le nom du fichier et les commandes de lecture, de position et de volume. Le lecteur accepte aussi l’extension `.wepm` si le contenu est un WebM. Pour la diffusion web, privilégiez l’extension standard `.webm` et les types MIME `audio/webm` ou `video/webm`.
- **Vidéos web** — MP4, WebM, Ogg vidéo et autres formats lisibles par le navigateur passent par son lecteur vidéo natif. La compatibilité dépend du conteneur et des codecs. Prévoyez le bon type MIME et des requêtes HTTP par plages pour la navigation dans les fichiers volumineux.
- **Local** — Les fichiers déposés sont traités dans le navigateur. Les liens externes contenus dans un projet local ou une archive demandent un accord. Les chemins Windows ne sont pas des URL web.
- **Réseau** — Sur une page HTTPS, servez les médias en HTTPS. Pour un .drime ou .zdrime hébergé sur un autre domaine, le serveur doit autoriser l’origine de la page intégratrice via CORS. Le chargement du document se fait sans cookies. Si le site utilise une politique CSP, prévoyez le script, ses styles intégrés, les origines de téléchargement et les médias locaux en `blob:` et `data:`.
- **Compatibilité DRIME** — Le lecteur restitue les mouvements standard, les zooms, le cadrage responsive, les sous-titres, les titres et les pistes sonores. Les scripts personnalisés embarqués ne sont jamais exécutés. Pour ces effets, le lecteur conserve une présentation simplifiée.

## Développement

Depuis ce dossier, avec Node.js 24 et npm, exécutez les commandes suivantes.

```sh
npm ci
npm test
npm run build
```

Les tests construisent leurs propres données, y compris les archives avec descripteurs de données. Le fichier compilé `drime-player.js` est versionné pour permettre l’hébergement statique. Après une modification de `src/`, reconstruisez-le et recopiez le même fichier sous `assets/player/4.2/` dans le dépôt du site. Les fichiers de la branche 4.1 restent à la racine du dépôt.
