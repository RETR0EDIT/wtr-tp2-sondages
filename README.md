# Web Temps Réel — TP noté 2 : sondages en direct (socket.io)

Dépôt Git : https://github.com/RETR0EDIT/wtr-tp2-sondages

Outil de sondages en direct pour un salon de conférences : plusieurs salles, un animateur qui ouvre et clôt des sondages, des participants qui votent et voient les résultats évoluer en temps réel.

## Lancement

Prérequis : Docker uniquement.

```bash
docker compose up --build -d
```

- Client (pages web) : http://localhost:3000
  - Participant : http://localhost:3000/
  - Animateur : http://localhost:3000/admin
- Serveur socket.io : http://localhost:4000

Arrêt : `docker compose down`.

### Token de test de l'animateur

```
esgi-animateur-2026
```

Le token est lu dans la variable d'environnement `ADMIN_TOKEN` du serveur. Sans fichier `.env`, `docker-compose.yml` utilise la valeur par défaut ci-dessus. Pour la changer : `cp .env.example .env`, puis modifier `ADMIN_TOKEN`.

### Variables d'environnement (`.env.example`)

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `ADMIN_TOKEN` | Token de l'espace animateur | `esgi-animateur-2026` |
| `CLIENT_ORIGIN` | Origine autorisée (CORS socket.io) | `http://localhost:3000` |
| `PUBLIC_SERVER_URL` | URL du serveur socket.io vue par le navigateur | `http://localhost:4000` |

### Lancement sans Docker (développement)

```bash
cd server && npm install && npm run build && ADMIN_TOKEN=esgi-animateur-2026 npm start
cd client && npm install && npm start
```

## Architecture

- `server/` : Node.js 20, Express 5, TypeScript (strict, aucun `any`), socket.io 4. Données en mémoire.
  - `src/types.ts` : les trois types imposés (`Participant`, `Poll`, `Vote`) et le typage des événements.
  - `src/store.ts` : état en mémoire et règles métier (validation pseudo, sondages, votes).
  - `src/index.ts` : serveur HTTP + socket.io, namespaces `/` (participants) et `/admin` (animateur).
- `client/` : application séparée, servie par son propre serveur Express (JavaScript simple).
  - `public/index.html` + `participant.js` : page participant.
  - `public/admin.html` + `admin.js` : page animateur.

Tout le temps réel passe par socket.io, en transport WebSocket uniquement (`transports: ["websocket"]` côté serveur et client) : ni SSE, ni polling, ni long polling.

Salles disponibles : `Amphi A`, `Salle B`, `Salle C`, `Salle D`.

## Événements socket.io

Les réponses directes utilisent les acknowledgements socket.io, au format `Ack` :
`{ ok: true, ...données }` ou `{ ok: false, reason: string }`.

### Namespace participants `/`

Connexion : `io("http://localhost:4000", { transports: ["websocket"], auth: { pseudo, sessionId? } })`.
Le serveur refuse la connexion (événement `connect_error`, `err.message` = raison) si le pseudo est absent, vide, trop long ou déjà pris par un participant connecté. `sessionId` (optionnel) est celui reçu dans `session` ; il permet de reprendre sa session après une coupure.

| Événement | Sens | Données | Description |
| --- | --- | --- | --- |
| `room:join` | client → serveur | `room: string`, ack `{ ok: true, room } \| { ok: false, reason }` | Rejoindre une salle (quitte l'ancienne) |
| `room:leave` | client → serveur | ack `{ ok: true }` | Quitter la salle courante |
| `vote` | client → serveur | `{ pollId: number, choice: string }`, ack `{ ok: true } \| { ok: false, reason }` | Voter. Refus : sondage introuvable, sondage clos, choix inconnu, participant hors de la salle, vote déjà fait |
| `session` | serveur → client | `{ pseudo, sessionId, room: string \| null, rooms: string[] }` | Envoyé à la connexion : session, salle courante, liste des salles |
| `presence` | serveur → salle | `{ room: string, members: string[] }` | Liste des présents, à chaque arrivée, départ ou déconnexion |
| `poll:state` | serveur → client | `{ poll: Poll \| null, results: Record<string, number>, endsAt: number \| null, myChoice: string \| null }` | Sondage de la salle : à l'ouverture, à l'arrivée dans une salle, à la reconnexion |
| `poll:results` | serveur → salle | `{ pollId: number, results: Record<string, number> }` | Résultats en direct après chaque vote accepté |
| `poll:closed` | serveur → salle | `{ poll: Poll, results: Record<string, number> }` | Clôture : résultats finaux |
| `message` | serveur → un participant | `{ from: string, text: string, at: number }` | Message privé de l'animateur |

### Namespace animateur `/admin`

Connexion : `io("http://localhost:4000/admin", { transports: ["websocket"], auth: { token } })`.
Mauvais token : `connect_error` avec le message `Token animateur invalide`.

| Événement | Sens | Données | Description |
| --- | --- | --- | --- |
| `poll:open` | client → serveur | `{ room, question, choices: string[], durationSec: number \| null }`, ack `{ ok: true, poll } \| { ok: false, reason }` | Ouvrir un sondage (2 à 4 choix distincts, durée optionnelle 5–3600 s). Refus si invalide ou si un sondage est déjà ouvert dans la salle |
| `poll:close` | client → serveur | `{ room }`, ack `{ ok: true, poll, results } \| { ok: false, reason }` | Clore le sondage ouvert de la salle |
| `message:send` | client → serveur | `{ pseudo, text }`, ack `{ ok: true } \| { ok: false, reason }` | Message privé à un participant présent dans une salle |
| `overview` | serveur → animateurs | `RoomOverview[]` = `{ room, members: string[], poll: Poll \| null, results, votedCount: number, endsAt: number \| null }[]` | État de toutes les salles, à chaque changement |
| `poll:results` | serveur → animateurs | `{ room, pollId, results }` | Résultats en direct après chaque vote |
| `poll:closed` | serveur → animateurs | `{ poll, results }` | Un sondage a été clos (manuellement ou par minuterie) |

## Avancement

### Exigences

- [x] F1 — Pseudo contrôlé à la connexion (absent, vide, déjà pris), raison affichée
- [x] F2 — 4 salles, changement de salle, jamais deux salles à la fois
- [x] F3 — Liste des présents à jour (arrivée, départ, déconnexion)
- [x] F4 — Espace animateur séparé, protégé par token (`ADMIN_TOKEN`), refus affiché
- [x] F5 — Ouverture de sondage (question, 2 à 4 choix), confirmation ou refus motivé
- [x] F6 — Clôture : plus aucun vote accepté, résultats finaux envoyés à la salle
- [x] F7 — Sondage reçu à l'ouverture et par les arrivants, avec les résultats actuels
- [x] F8 — Vote validé par le serveur, réponse directe (accepté ou refus motivé)
- [x] F9 — Résultats en direct pour la salle et l'animateur seulement
- [x] F10 — Un vote par pseudo et par sondage, même après déconnexion

### Bonus

- [x] B1 — Reconnexion après coupure réseau : retour automatique dans la salle, sondage, résultats et choix voté (session `sessionId` conservée côté navigateur)
- [x] B2 — Durée de sondage : clôture automatique et compte à rebours
- [x] B3 — L'animateur voit, pour chaque salle, le nombre de présents et de votants
- [x] B4 — Message privé de l'animateur à un participant présent

### Non terminé

Rien.
