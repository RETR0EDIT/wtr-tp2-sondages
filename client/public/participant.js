// Page participant
const { $, esc, renderResults, formatRemaining } = window.ui;

const STORAGE_KEY = "wtr-session";
let socket = null;
let currentRoom = null;
let rooms = [];
// État du sondage affiché
let state = { poll: null, results: {}, endsAt: null, myChoice: null };

function setStatus(text) {
  $("status").textContent = text;
}

function showLogin(errorText) {
  $("login").classList.remove("hidden");
  $("app").classList.add("hidden");
  $("login-error").textContent = errorText ?? "";
  setStatus("Déconnecté");
}

function renderRooms() {
  const container = $("rooms");
  container.innerHTML = "";
  for (const room of rooms) {
    const btn = document.createElement("button");
    btn.textContent = room;
    if (room === currentRoom) btn.classList.add("active");
    btn.addEventListener("click", () => joinRoom(room));
    container.appendChild(btn);
  }
  $("current-room").textContent = currentRoom ? `Vous êtes dans « ${currentRoom} ».` : "Vous n'êtes dans aucune salle.";
  $("leave").classList.toggle("hidden", currentRoom === null);
  $("room-panel").classList.toggle("hidden", currentRoom === null);
}

function renderPoll() {
  const box = $("poll");
  box.innerHTML = "";
  if (!state.poll) {
    box.innerHTML = '<p class="muted">Aucun sondage pour le moment.</p>';
    return;
  }
  if (state.poll.open && state.endsAt) {
    const t = document.createElement("p");
    t.innerHTML = `⏱ Temps restant : <strong id="remaining">${formatRemaining(state.endsAt)}</strong>`;
    box.appendChild(t);
  }
  box.appendChild(renderResults(state.poll, state.results, state.myChoice, vote));
}

function joinRoom(room) {
  $("room-error").textContent = "";
  socket.emit("room:join", room, (res) => {
    if (!res.ok) {
      $("room-error").textContent = res.reason;
      return;
    }
    currentRoom = res.room;
    $("vote-feedback").textContent = "";
    renderRooms();
  });
}

function vote(choice) {
  if (!state.poll) return;
  const fb = $("vote-feedback");
  socket.emit("vote", { pollId: state.poll.id, choice }, (res) => {
    if (res.ok) {
      fb.className = "success";
      fb.textContent = `Vote accepté : « ${choice} »`;
      state.myChoice = choice;
      renderPoll();
    } else {
      fb.className = "error";
      fb.textContent = `Vote refusé : ${res.reason}`;
    }
  });
}

function connect(pseudo, sessionId) {
  if (socket) socket.disconnect();
  setStatus("Connexion…");
  socket = io(window.SERVER_URL, {
    transports: ["websocket"],
    auth: { pseudo, sessionId },
  });

  socket.on("connect", () => setStatus(`Connecté en tant que ${pseudo}`));

  // F1 : refus du serveur affiché dans le navigateur
  socket.on("connect_error", (err) => {
    if (socket.active) {
      // Erreur réseau temporaire : socket.io retente seul
      setStatus("Serveur injoignable, nouvelle tentative…");
      return;
    }
    // Refus par le middleware du serveur
    sessionStorage.removeItem(STORAGE_KEY);
    showLogin(`Connexion refusée : ${err.message}`);
  });

  socket.on("disconnect", (reason) => {
    if (reason === "io client disconnect") return;
    setStatus("Connexion perdue, reconnexion…");
  });

  socket.on("session", (payload) => {
    // On garde la session pour revenir automatiquement après une coupure (B1)
    socket.auth = { pseudo: payload.pseudo, sessionId: payload.sessionId };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ pseudo: payload.pseudo, sessionId: payload.sessionId }));
    rooms = payload.rooms;
    currentRoom = payload.room;
    $("me").textContent = payload.pseudo;
    $("login").classList.add("hidden");
    $("app").classList.remove("hidden");
    if (currentRoom === null) state = { poll: null, results: {}, endsAt: null, myChoice: null };
    renderRooms();
    renderPoll();
  });

  socket.on("presence", ({ room, members }) => {
    if (room !== currentRoom) return;
    $("member-count").textContent = String(members.length);
    $("members").innerHTML = members.map((m) => `<li>${esc(m)}</li>`).join("");
  });

  socket.on("poll:state", (payload) => {
    state = payload;
    renderPoll();
  });

  socket.on("poll:results", ({ pollId, results }) => {
    if (!state.poll || state.poll.id !== pollId) return;
    state.results = results;
    renderPoll();
  });

  socket.on("poll:closed", ({ poll, results }) => {
    state = { poll, results, endsAt: null, myChoice: state.poll && state.poll.id === poll.id ? state.myChoice : null };
    renderPoll();
  });

  // B4 : message privé de l'animateur
  socket.on("message", ({ from, text, at }) => {
    const div = document.createElement("div");
    div.className = "toast";
    div.innerHTML = `<strong>${esc(from)}</strong> (${new Date(at).toLocaleTimeString()}) : ${esc(text)}`;
    $("messages").prepend(div);
  });
}

$("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  connect($("pseudo").value, undefined);
});

$("leave").addEventListener("click", () => {
  socket.emit("room:leave", (res) => {
    if (!res.ok) return;
    currentRoom = null;
    state = { poll: null, results: {}, endsAt: null, myChoice: null };
    renderRooms();
    renderPoll();
  });
});

$("logout").addEventListener("click", () => {
  sessionStorage.removeItem(STORAGE_KEY);
  if (socket) socket.disconnect();
  socket = null;
  currentRoom = null;
  showLogin();
});

// B2 : compte à rebours
setInterval(() => {
  const el = document.getElementById("remaining");
  if (el && state.endsAt) el.textContent = formatRemaining(state.endsAt);
}, 500);

// Reprise de session après rechargement de la page
const saved = sessionStorage.getItem(STORAGE_KEY);
if (saved) {
  try {
    const { pseudo, sessionId } = JSON.parse(saved);
    $("pseudo").value = pseudo;
    connect(pseudo, sessionId);
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
  }
}
