// Page animateur
const { $, esc, renderResults, formatRemaining } = window.ui;

const TOKEN_KEY = "wtr-admin-token";
let socket = null;
let rooms = []; // dernier état reçu (RoomOverview[])

function setFeedback(id, ok, text) {
  const el = $(id);
  el.className = ok ? "success" : "error";
  el.textContent = text;
}

function fillSelect(select, values, keep) {
  const previous = keep ? select.value : null;
  select.innerHTML = values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  if (previous && values.includes(previous)) select.value = previous;
}

function renderMsgPseudos() {
  const room = rooms.find((r) => r.room === $("msg-room").value);
  fillSelect($("msg-pseudo"), room ? room.members : [], true);
}

function render() {
  const names = rooms.map((r) => r.room);
  if ($("room").options.length !== names.length) fillSelect($("room"), names, true);
  if ($("msg-room").options.length !== names.length) fillSelect($("msg-room"), names, true);
  renderMsgPseudos();

  const grid = $("rooms");
  grid.innerHTML = "";
  for (const r of rooms) {
    const card = document.createElement("div");
    card.className = "card";
    // B3 : présents et nombre de votants
    card.innerHTML = `<h2>${esc(r.room)}</h2>
      <p><strong>${r.members.length}</strong> présent(s) · <strong>${r.votedCount}</strong> ont voté</p>
      <ul class="members">${r.members.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`;
    if (r.poll) {
      if (r.poll.open && r.endsAt) {
        const t = document.createElement("p");
        t.innerHTML = `⏱ <span class="remaining" data-ends="${r.endsAt}">${formatRemaining(r.endsAt)}</span>`;
        card.appendChild(t);
      }
      card.appendChild(renderResults(r.poll, r.results, null, null));
      if (r.poll.open) {
        const btn = document.createElement("button");
        btn.className = "danger";
        btn.textContent = "Clore le sondage";
        btn.addEventListener("click", () => closePoll(r.room));
        card.appendChild(btn);
      }
    } else {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Aucun sondage.";
      card.appendChild(p);
    }
    grid.appendChild(card);
  }
}

function closePoll(room) {
  socket.emit("poll:close", { room }, (res) => {
    if (res.ok) setFeedback("open-feedback", true, `Sondage clos dans « ${room} ».`);
    else setFeedback("open-feedback", false, `Clôture refusée : ${res.reason}`);
  });
}

function connect(token) {
  if (socket) socket.disconnect();
  $("status").textContent = "Connexion…";
  socket = io(`${window.SERVER_URL}/admin`, { transports: ["websocket"], auth: { token } });

  socket.on("connect", () => {
    sessionStorage.setItem(TOKEN_KEY, token);
    $("status").textContent = "Connecté (animateur)";
    $("login").classList.add("hidden");
    $("app").classList.remove("hidden");
  });

  // F4 : refus affiché dans le navigateur
  socket.on("connect_error", (err) => {
    if (socket.active) {
      $("status").textContent = "Serveur injoignable, nouvelle tentative…";
      return;
    }
    sessionStorage.removeItem(TOKEN_KEY);
    $("login").classList.remove("hidden");
    $("app").classList.add("hidden");
    $("status").textContent = "Déconnecté";
    $("login-error").textContent = `Accès refusé : ${err.message}`;
  });

  socket.on("disconnect", (reason) => {
    if (reason !== "io client disconnect") $("status").textContent = "Connexion perdue, reconnexion…";
  });

  socket.on("overview", (payload) => {
    rooms = payload;
    render();
  });

  // F9 : résultats en direct (déjà inclus dans overview, mis à jour ici aussi)
  socket.on("poll:results", ({ room, pollId, results }) => {
    const r = rooms.find((x) => x.room === room);
    if (r && r.poll && r.poll.id === pollId) {
      r.results = results;
      render();
    }
  });

  socket.on("poll:closed", ({ poll }) => {
    setFeedback("open-feedback", true, `Sondage « ${poll.question} » clos dans « ${poll.room} ».`);
  });
}

$("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  connect($("token").value);
});

$("open-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const choices = [...document.querySelectorAll(".choice-input")].map((i) => i.value).filter((v) => v.trim() !== "");
  const durationRaw = $("duration").value.trim();
  const payload = {
    room: $("room").value,
    question: $("question").value,
    choices,
    durationSec: durationRaw === "" ? null : Number(durationRaw),
  };
  socket.emit("poll:open", payload, (res) => {
    if (res.ok) {
      setFeedback("open-feedback", true, `Sondage n°${res.poll.id} ouvert dans « ${res.poll.room} ».`);
      $("question").value = "";
      document.querySelectorAll(".choice-input").forEach((i) => (i.value = ""));
      $("duration").value = "";
    } else {
      setFeedback("open-feedback", false, `Ouverture refusée : ${res.reason}`);
    }
  });
});

$("msg-room").addEventListener("change", renderMsgPseudos);

$("msg-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const pseudo = $("msg-pseudo").value;
  if (!pseudo) {
    setFeedback("msg-feedback", false, "Aucun participant sélectionné");
    return;
  }
  socket.emit("message:send", { pseudo, text: $("msg-text").value }, (res) => {
    if (res.ok) {
      setFeedback("msg-feedback", true, `Message envoyé à ${pseudo}.`);
      $("msg-text").value = "";
    } else {
      setFeedback("msg-feedback", false, `Envoi refusé : ${res.reason}`);
    }
  });
});

setInterval(() => {
  document.querySelectorAll(".remaining").forEach((el) => {
    el.textContent = formatRemaining(Number(el.dataset.ends));
  });
}, 500);

const savedToken = sessionStorage.getItem(TOKEN_KEY);
if (savedToken) connect(savedToken);
