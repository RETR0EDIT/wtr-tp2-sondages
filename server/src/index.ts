import { createServer } from "node:http";
import express from "express";
import { Server, type Namespace, type Socket } from "socket.io";
import * as store from "./store.js";
import type {
  AdminClientToServer,
  AdminServerToClient,
  EmptyEvents,
  ParticipantClientToServer,
  ParticipantServerToClient,
  ParticipantSocketData,
  Poll,
  PollState,
  RoomOverview,
} from "./types.js";

const PORT = Number(process.env.PORT ?? 4000);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? "";
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:3000";

if (ADMIN_TOKEN.length === 0) {
  console.warn("[warn] ADMIN_TOKEN non défini : l'espace animateur refusera toutes les connexions");
}

const app = express();
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: CLIENT_ORIGIN.split(",").map((o) => o.trim()) },
  transports: ["websocket"], // temps réel : WebSocket uniquement, pas de long polling
  pingInterval: 5000,
  pingTimeout: 5000,
});

type ParticipantSocket = Socket<ParticipantClientToServer, ParticipantServerToClient, EmptyEvents, ParticipantSocketData>;
type AdminSocket = Socket<AdminClientToServer, AdminServerToClient, EmptyEvents, EmptyEvents>;

const participantsNs: Namespace<ParticipantClientToServer, ParticipantServerToClient, EmptyEvents, ParticipantSocketData> =
  io.of("/") as unknown as Namespace<ParticipantClientToServer, ParticipantServerToClient, EmptyEvents, ParticipantSocketData>;
const adminNs: Namespace<AdminClientToServer, AdminServerToClient, EmptyEvents, EmptyEvents> =
  io.of("/admin") as unknown as Namespace<AdminClientToServer, AdminServerToClient, EmptyEvents, EmptyEvents>;

const roomKey = (room: string): string => `room:${room}`;

// ---------- Diffusions ----------

function pollStateFor(room: string, pseudo: string | null): PollState {
  const poll = store.lastPollOf(room);
  if (!poll) return { poll: null, results: {}, endsAt: null, myChoice: null };
  return {
    poll,
    results: store.resultsOf(poll),
    endsAt: poll.open ? store.endsAtOf(poll.id) : null,
    myChoice: pseudo ? store.choiceOf(poll.id, pseudo) : null,
  };
}

function overview(): RoomOverview[] {
  return store.ROOMS.map((room) => {
    const poll = store.lastPollOf(room);
    return {
      room,
      members: store.membersOf(room),
      poll,
      results: poll ? store.resultsOf(poll) : {},
      votedCount: poll ? store.voteCount(poll.id) : 0,
      endsAt: poll && poll.open ? store.endsAtOf(poll.id) : null,
    };
  });
}

/** B3 + F9 : l'animateur reçoit l'état de toutes les salles en direct. */
function broadcastOverview(): void {
  adminNs.emit("overview", overview());
}

/** F3 : liste des présents à jour, envoyée aux seuls membres de la salle. */
function broadcastPresence(room: string): void {
  participantsNs.to(roomKey(room)).emit("presence", { room, members: store.membersOf(room) });
  broadcastOverview();
}

function broadcastClosed(poll: Poll): void {
  const results = store.resultsOf(poll);
  participantsNs.to(roomKey(poll.room)).emit("poll:closed", { poll, results });
  adminNs.emit("poll:closed", { poll, results });
  broadcastOverview();
}

// ---------- Salles ----------

function leaveCurrentRoom(socket: ParticipantSocket): void {
  const participant = store.getParticipant(socket.data.pseudo);
  if (!participant || participant.room === null) return;
  const old = participant.room;
  participant.room = null;
  void socket.leave(roomKey(old));
  broadcastPresence(old);
}

function enterRoom(socket: ParticipantSocket, room: string): void {
  const participant = store.getParticipant(socket.data.pseudo);
  if (!participant) return;
  // F2 : jamais dans deux salles à la fois
  for (const r of store.ROOMS) {
    if (r !== room) void socket.leave(roomKey(r));
  }
  const previous = participant.room;
  participant.room = room;
  void socket.join(roomKey(room));
  if (previous !== null && previous !== room) broadcastPresence(previous);
  broadcastPresence(room);
  // F7 : l'arrivant reçoit aussitôt le sondage (et les résultats actuels)
  socket.emit("poll:state", pollStateFor(room, participant.pseudo));
}

// ---------- Namespace participants ----------

// F1 : contrôle du pseudo dès la connexion (refus => connect_error côté navigateur)
participantsNs.use((socket, next) => {
  const auth: Record<string, unknown> = socket.handshake.auth;
  const result = store.login(auth.pseudo, auth.sessionId);
  if (!result.ok) {
    next(new Error(result.reason));
    return;
  }
  socket.data.pseudo = result.participant.pseudo;
  socket.data.sessionId = result.sessionId;
  next();
});

participantsNs.on("connection", (socket: ParticipantSocket) => {
  const { pseudo, sessionId } = socket.data;
  const previousSocketId = store.getSocketId(pseudo);
  store.attachSocket(pseudo, socket.id);
  // Reconnexion alors que l'ancien socket n'a pas encore expiré : on le coupe
  if (previousSocketId && previousSocketId !== socket.id) {
    participantsNs.sockets.get(previousSocketId)?.disconnect(true);
  }

  const participant = store.getParticipant(pseudo);
  socket.emit("session", { pseudo, sessionId, room: participant?.room ?? null, rooms: store.ROOMS });

  // B1 : retour automatique dans la salle après une coupure
  if (participant && participant.room !== null) {
    enterRoom(socket, participant.room);
  } else {
    broadcastOverview();
  }

  socket.on("room:join", (room, ack) => {
    if (typeof ack !== "function") return;
    if (!store.isValidRoom(room)) {
      ack({ ok: false, reason: "Salle inconnue" });
      return;
    }
    enterRoom(socket, room);
    ack({ ok: true, room });
  });

  socket.on("room:leave", (ack) => {
    if (typeof ack !== "function") return;
    leaveCurrentRoom(socket);
    ack({ ok: true });
  });

  // F8 : réponse directe via acknowledgement
  socket.on("vote", (payload, ack) => {
    if (typeof ack !== "function") return;
    if (typeof payload !== "object" || payload === null) {
      ack({ ok: false, reason: "Données de vote invalides" });
      return;
    }
    const result = store.castVote(pseudo, payload.pollId, payload.choice);
    if (!result.ok) {
      ack(result);
      return;
    }
    ack({ ok: true });
    // F9 : résultats en direct pour la salle et l'animateur uniquement
    const results = store.resultsOf(result.poll);
    participantsNs.to(roomKey(result.poll.room)).emit("poll:results", { pollId: result.poll.id, results });
    adminNs.emit("poll:results", { room: result.poll.room, pollId: result.poll.id, results });
    broadcastOverview();
  });

  socket.on("disconnect", () => {
    // La salle est conservée dans Participant.room pour la reconnexion (B1),
    // mais le participant n'apparaît plus dans la liste des présents (F3).
    if (!store.detachSocket(pseudo, socket.id)) return;
    const p = store.getParticipant(pseudo);
    if (p && p.room !== null) broadcastPresence(p.room);
    else broadcastOverview();
  });
});

// ---------- Namespace animateur ----------

// F4 : accès réservé au détenteur du token (variable d'environnement ADMIN_TOKEN)
adminNs.use((socket, next) => {
  const auth: Record<string, unknown> = socket.handshake.auth;
  if (ADMIN_TOKEN.length === 0 || auth.token !== ADMIN_TOKEN) {
    next(new Error("Token animateur invalide"));
    return;
  }
  next();
});

adminNs.on("connection", (socket: AdminSocket) => {
  socket.emit("overview", overview());

  socket.on("poll:open", (payload, ack) => {
    if (typeof ack !== "function") return;
    if (typeof payload !== "object" || payload === null) {
      ack({ ok: false, reason: "Données invalides" });
      return;
    }
    const result = store.openPoll(payload.room, payload.question, payload.choices, payload.durationSec);
    if (!result.ok) {
      ack(result);
      return;
    }
    const { poll } = result;
    // B2 : clôture automatique
    if (typeof payload.durationSec === "number") {
      store.scheduleClose(poll.id, payload.durationSec, () => {
        const closed = store.closePoll(poll.room);
        if (closed.ok) broadcastClosed(closed.poll);
      });
    }
    ack({ ok: true, poll });
    // F7 : les membres de la salle reçoivent le sondage dès son ouverture
    for (const member of store.membersOf(poll.room)) {
      const id = store.getSocketId(member);
      if (id) participantsNs.to(id).emit("poll:state", pollStateFor(poll.room, member));
    }
    broadcastOverview();
  });

  socket.on("poll:close", (payload, ack) => {
    if (typeof ack !== "function") return;
    if (typeof payload !== "object" || payload === null) {
      ack({ ok: false, reason: "Données invalides" });
      return;
    }
    const result = store.closePoll(payload.room);
    if (!result.ok) {
      ack(result);
      return;
    }
    ack({ ok: true, poll: result.poll, results: result.results });
    // F6 : la salle reçoit les résultats finaux
    broadcastClosed(result.poll);
  });

  // B4 : message privé à un seul participant
  socket.on("message:send", (payload, ack) => {
    if (typeof ack !== "function") return;
    if (typeof payload !== "object" || payload === null) {
      ack({ ok: false, reason: "Données invalides" });
      return;
    }
    const { pseudo, text } = payload;
    if (typeof text !== "string" || text.trim().length === 0) {
      ack({ ok: false, reason: "Message vide" });
      return;
    }
    if (typeof pseudo !== "string") {
      ack({ ok: false, reason: "Destinataire invalide" });
      return;
    }
    const participant = store.getParticipant(pseudo);
    const socketId = store.getSocketId(pseudo);
    if (!participant || participant.room === null || socketId === null) {
      ack({ ok: false, reason: "Ce participant n'est présent dans aucune salle" });
      return;
    }
    participantsNs.to(socketId).emit("message", { from: "Animateur", text: text.trim(), at: Date.now() });
    ack({ ok: true });
  });
});

httpServer.listen(PORT, () => {
  console.log(`Serveur socket.io sur le port ${PORT} (origine client : ${CLIENT_ORIGIN})`);
});
