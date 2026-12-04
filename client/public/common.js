// Fonctions partagées par les deux pages
window.ui = {
  $(id) {
    return document.getElementById(id);
  },
  esc(text) {
    const div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  },
  // Rendu d'un sondage avec barres de résultats
  renderResults(poll, results, myChoice, onVote) {
    const total = Object.values(results).reduce((a, b) => a + b, 0);
    const wrap = document.createElement("div");
    const head = document.createElement("div");
    head.innerHTML = `<strong>${ui.esc(poll.question)}</strong> <span class="badge ${poll.open ? "open" : "closed"}">${
      poll.open ? "ouvert" : "clos — résultats finaux"
    }</span>`;
    wrap.appendChild(head);
    for (const choice of poll.choices) {
      const count = results[choice] ?? 0;
      const pct = total === 0 ? 0 : Math.round((count / total) * 100);
      const row = document.createElement("div");
      row.className = "choice" + (myChoice === choice ? " mine" : "");
      const canVote = onVote && poll.open && myChoice === null;
      row.innerHTML = `<div class="choice-head"><span>${ui.esc(choice)}${
        myChoice === choice ? " ✔ <em>(votre vote)</em>" : ""
      }</span><span>${count} vote(s) · ${pct}%</span></div><div class="bar"><span style="width:${pct}%"></span></div>`;
      if (canVote) {
        const btn = document.createElement("button");
        btn.textContent = "Voter";
        btn.style.marginTop = "4px";
        btn.addEventListener("click", () => onVote(choice));
        row.querySelector(".choice-head").appendChild(btn);
      }
      wrap.appendChild(row);
    }
    const foot = document.createElement("p");
    foot.className = "muted";
    foot.textContent = `${total} vote(s) au total`;
    wrap.appendChild(foot);
    return wrap;
  },
  formatRemaining(endsAt) {
    const s = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  },
};
