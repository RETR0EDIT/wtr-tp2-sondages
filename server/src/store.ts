import { randomUUID } from "node:crypto";
import type { Participant, Poll, Results, Vote } from "./types.js";

// Salles du salon (F2 : au moins 3)
export const ROOMS: string[] = ["Amphi A", "Salle B", "Salle C", "Salle D"];

type Session = {
  sessionId: string;
  socketId: string | null; // null = participant déconnecté
};

// Données en mémoire
const participants = new Map<string, Participant>();
const sessions = new Map<string, Session>();
const polls: Poll[] = [];
const votes: Vote[] = [];
const deadlines = new Map<number, { endsAt: number; timer: NodeJS.Timeout }>();
let nextPollId = 1;

export type LoginResult =
  | { ok: true; participant: Participant; sessionId: string; previousSocketId: string | null }
  | { ok: false; reason: string };

/**
 * F1 + B1 : contrôle du pseudo à la connexion.
 * - pseudo absent / vide => refus
 * - pseudo déjà pris par un participant connecté => refus,
 *   sauf si le client présente le sessionId de cette même session (reconnexion après coupure).
 */
export function login(rawPseudo: unknown, rawSessionId: unknown): LoginResult {
  if (rawPseudo === undefined || rawPseudo === null) return { ok: false, reason: "Pseudo absent" };
  if (typeof rawPseudo !== "string") return { ok: false, reason: "Pseudo invalide" };
  const pseudo = rawPseudo.trim();
  if (pseudo.length === 0) return { ok: false, reason: "Pseudo vide" };
  if (pseudo.length > 24) return { ok: false, reason: "Pseudo trop long (24 caractères max)" };

  const sessionId = typeof rawSessionId === "string" ? rawSessionId : null;
  const existing = sessions.get(pseudo);
  const participant = participants.get(pseudo);

  if (existing && participant && sessionId !== null && existing.sessionId === sessionId) {
    // Reconnexion de la même session : on reprend la salle (B1)
    return { ok: true, participant, sessionId, previousSocketId: existing.socketId };
  }
  if (existing && existing.socketId !== null) {
    return { ok: false, reason: `Le pseudo « ${pseudo} » est déjà pris par un participant connecté` };
  }
  // Nouvelle session (pseudo libre, ou pseudo d'un participant déconnecté : ses votes restent liés au pseudo, F10)
  const fresh: Participant = { pseudo, room: null };
  participants.set(pseudo, fresh);
  const newSessionId = randomUUID();
  sessions.set(pseudo, { sessionId: newSessionId, socketId: null });
  return { ok: true, participant: fresh, sessionId: newSessionId, previousSocketId: null };
}

export function attachSocket(pseudo: string, socketId: string): void {
  const s = sessions.get(pseudo);
  if (s) s.socketId = socketId;
}

/** Retourne true si le socket était bien le socket courant du participant. */
export function detachSocket(pseudo: string, socketId: string): boolean {
  const s = sessions.get(pseudo);
  if (!s || s.socketId !== socketId) return false;
  s.socketId = null;
  return true;
}

export function getSocketId(pseudo: string): string | null {
  return sessions.get(pseudo)?.socketId ?? null;
}

export function isOnline(pseudo: string): boolean {
  return getSocketId(pseudo) !== null;
}

export function getParticipant(pseudo: string): Participant | undefined {
  return participants.get(pseudo);
}

export function isValidRoom(room: unknown): room is string {
  return typeof room === "string" && ROOMS.includes(room);
}

/** F3 : présents = participants connectés dont la salle courante est `room`. */
export function membersOf(room: string): string[] {
  const list: string[] = [];
  for (const p of participants.values()) {
    if (p.room === room && isOnline(p.pseudo)) list.push(p.pseudo);
  }
  return list.sort((a, b) => a.localeCompare(b));
}

export function openPollOf(room: string): Poll | null {
  return polls.find((p) => p.room === room && p.open) ?? null;
}

/** Dernier sondage de la salle (ouvert ou clos) : les résultats finaux restent affichés. */
export function lastPollOf(room: string): Poll | null {
  for (let i = polls.length - 1; i >= 0; i--) {
    if (polls[i].room === room) return polls[i];
  }
  return null;
}

export function getPoll(id: number): Poll | undefined {
  return polls.find((p) => p.id === id);
}

export function resultsOf(poll: Poll): Results {
  const results: Results = {};
  for (const c of poll.choices) results[c] = 0;
  for (const v of votes) {
    if (v.pollId === poll.id) results[v.choice] = (results[v.choice] ?? 0) + 1;
  }
  return results;
}

export function voteCount(pollId: number): number {
  return votes.filter((v) => v.pollId === pollId).length;
}

export function choiceOf(pollId: number, pseudo: string): string | null {
  return votes.find((v) => v.pollId === pollId && v.pseudo === pseudo)?.choice ?? null;
}

export function endsAtOf(pollId: number): number | null {
  return deadlines.get(pollId)?.endsAt ?? null;
}

export type OpenResult = { ok: true; poll: Poll } | { ok: false; reason: string };

/** F5 : validation et ouverture d'un sondage. */
export function openPoll(room: unknown, question: unknown, choices: unknown, durationSec: unknown): OpenResult {
  if (!isValidRoom(room)) return { ok: false, reason: "Salle inconnue" };
  if (typeof question !== "string" || question.trim().length === 0) {
    return { ok: false, reason: "La question est vide" };
  }
  if (!Array.isArray(choices) || !choices.every((c): c is string => typeof c === "string")) {
    return { ok: false, reason: "Les choix sont invalides" };
  }
  const cleaned = choices.map((c) => c.trim()).filter((c) => c.length > 0);
  if (cleaned.length < 2 || cleaned.length > 4) {
    return { ok: false, reason: "Un sondage doit avoir entre 2 et 4 choix non vides" };
  }
  if (new Set(cleaned).size !== cleaned.length) return { ok: false, reason: "Les choix doivent être distincts" };
  if (durationSec !== null && durationSec !== undefined) {
    if (typeof durationSec !== "number" || !Number.isInteger(durationSec) || durationSec < 5 || durationSec > 3600) {
      return { ok: false, reason: "La durée doit être un entier entre 5 et 3600 secondes" };
    }
  }
  if (openPollOf(room)) return { ok: false, reason: `Un sondage est déjà ouvert dans « ${room} »` };

  const poll: Poll = { id: nextPollId++, room, question: question.trim(), choices: cleaned, open: true };
  polls.push(poll);
  return { ok: true, poll };
}

/** B2 : programme la clôture automatique. */
export function scheduleClose(pollId: number, durationSec: number, onExpire: () => void): number {
  const endsAt = Date.now() + durationSec * 1000;
  const timer = setTimeout(onExpire, durationSec * 1000);
  deadlines.set(pollId, { endsAt, timer });
  return endsAt;
}

export type CloseResult = { ok: true; poll: Poll; results: Results } | { ok: false; reason: string };

/** F6 : clôture du sondage ouvert d'une salle. */
export function closePoll(room: unknown): CloseResult {
  if (!isValidRoom(room)) return { ok: false, reason: "Salle inconnue" };
  const poll = openPollOf(room);
  if (!poll) return { ok: false, reason: `Aucun sondage ouvert dans « ${room} »` };
  poll.open = false;
  const d = deadlines.get(poll.id);
  if (d) {
    clearTimeout(d.timer);
    deadlines.delete(poll.id);
  }
  return { ok: true, poll, results: resultsOf(poll) };
}

export type VoteResult = { ok: true; poll: Poll } | { ok: false; reason: string };

/** F8 + F10 : validation d'un vote. */
export function castVote(pseudo: string, pollId: unknown, choice: unknown): VoteResult {
  if (typeof pollId !== "number") return { ok: false, reason: "Sondage invalide" };
  const poll = getPoll(pollId);
  if (!poll) return { ok: false, reason: "Sondage introuvable" };
  if (!poll.open) return { ok: false, reason: "Sondage clos" };
  if (typeof choice !== "string" || !poll.choices.includes(choice)) return { ok: false, reason: "Choix inconnu" };
  const participant = participants.get(pseudo);
  if (!participant || participant.room !== poll.room) {
    return { ok: false, reason: "Participant hors de la salle du sondage" };
  }
  if (choiceOf(poll.id, pseudo) !== null) return { ok: false, reason: "Vote déjà fait pour ce sondage" };
  const vote: Vote = { pollId: poll.id, pseudo, choice };
  votes.push(vote);
  return { ok: true, poll };
}
