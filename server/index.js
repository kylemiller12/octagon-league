import fs from "node:fs";
import path from "node:path";
import { createApp, ROOT } from "./app.js";

const dist = path.join(ROOT, "client", "dist", "index.html");
if (!fs.existsSync(dist)) {
  console.error("Missing client build. Run: npm run build");
  process.exit(1);
}

if (process.env.NODE_ENV === "production" && !process.env.SESSION_SECRET) {
  console.warn("SESSION_SECRET is not set. Set one before sharing the app.");
}

const { server, ready } = createApp();
ready
  .then(() => console.log("Octagon League database ready"))
  .catch((error) => console.error("Database boot failed:", error.message));
const port = Number(process.env.PORT || 8787);
server.listen(port, "0.0.0.0", () => {
  console.log(`Octagon League listening on http://127.0.0.1:${port}`);
});
