// Types imposés par le cahier des charges
export type Participant = {
  pseudo: string;
  room: string | null;
};

export type Poll = {
  id: number;
  room: string;
  question: string;
  choices: string[];
  open: boolean;
};

export type Vote = {
  pollId: Poll["id"];
  pseudo: Participant["pseudo"];
  choice: string;
};

// Types dérivés pour les échanges socket.io
export type Results = Record<string, number>;

// Réponse directe (acknowledgement) : succès avec données, ou refus motivé
export type Ack<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: string };

export type PollState = {
  poll: Poll | null;
  results: Results;
  endsAt: number | null;
  myChoice: string | null;
};

export type PresencePayload = {
  room: string;
  members: Participant["pseudo"][];
};

export type SessionPayload = {
  pseudo: string;
  sessionId: string;
  room: string | null;
  rooms: string[];
};

export type RoomOverview = {
  room: string;
  members: Participant["pseudo"][];
  poll: Poll | null;
  results: Results;
  votedCount: number;
  endsAt: number | null;
};

export type OpenPollInput = {
  room: string;
  question: string;
  choices: string[];
  durationSec: number | null;
};

// Namespace participants "/"
export interface ParticipantClientToServer {
  "room:join": (room: string, ack: (res: Ack<{ room: string }>) => void) => void;
  "room:leave": (ack: (res: Ack) => void) => void;
  vote: (payload: { pollId: number; choice: string }, ack: (res: Ack) => void) => void;
}

export interface ParticipantServerToClient {
  session: (payload: SessionPayload) => void;
  presence: (payload: PresencePayload) => void;
  "poll:state": (payload: PollState) => void;
  "poll:results": (payload: { pollId: number; results: Results }) => void;
  "poll:closed": (payload: { poll: Poll; results: Results }) => void;
  message: (payload: { from: string; text: string; at: number }) => void;
}

export interface ParticipantSocketData {
  pseudo: string;
  sessionId: string;
}

// Namespace animateur "/admin"
export interface AdminClientToServer {
  "poll:open": (payload: OpenPollInput, ack: (res: Ack<{ poll: Poll }>) => void) => void;
  "poll:close": (payload: { room: string }, ack: (res: Ack<{ poll: Poll; results: Results }>) => void) => void;
  "message:send": (payload: { pseudo: string; text: string }, ack: (res: Ack) => void) => void;
}

export interface AdminServerToClient {
  overview: (payload: RoomOverview[]) => void;
  "poll:results": (payload: { room: string; pollId: number; results: Results }) => void;
  "poll:closed": (payload: { poll: Poll; results: Results }) => void;
}

export type EmptyEvents = Record<string, never>;
