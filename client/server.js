// Serveur du client : sert les pages statiques (participant + animateur)
import express from "express";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_SERVER_URL = process.env.PUBLIC_SERVER_URL ?? "http://localhost:4000";

const app = express();

// URL du serveur socket.io, injectée dans le navigateur
app.get("/config.js", (_req, res) => {
  res.type("application/javascript").send(`window.SERVER_URL = ${JSON.stringify(PUBLIC_SERVER_URL)};`);
});

// Bibliothèque cliente socket.io
const ioClientDist = path.join(path.dirname(require.resolve("socket.io-client/package.json")), "dist");
app.use("/vendor", express.static(ioClientDist));

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});
app.use(express.static(path.join(__dirname, "public")));

app.listen(PORT, () => {
  console.log(`Client sur http://localhost:${PORT} (serveur socket.io : ${PUBLIC_SERVER_URL})`);
});
