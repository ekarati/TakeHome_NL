// Local dev: the same server handlers as the Vercel functions in api/, mounted
// as Vite middleware, so `npm run dev` is the whole app. Keys stay server-side.
import { execSync } from "node:child_process";
import { defineConfig, loadEnv } from "vite";
import { handleToken } from "./server/token.js";
import { handleSketch } from "./server/sketch.js";

const ROUTES = { "/api/token": handleToken, "/api/sketch": handleSketch };

function commitHash() {
  try {
    const hash = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    const dirty = execSync("git status --porcelain --untracked-files=no -- . :!docs/prompt-log.md", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    return dirty ? `${hash}+local` : hash;
  } catch {
    return "unknown";
  }
}

function apiRoutes(env) {
  return {
    name: "api-routes",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        const handler = ROUTES[path];
        if (!handler) return next();
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const request = new Request(`http://${req.headers.host}${req.url}`, {
          method: req.method,
          headers: req.headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
        });
        const response = await handler(request, env);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), "") };
  return {
    define: { __COMMIT__: JSON.stringify(process.env.APP_COMMIT ?? commitHash()) },
    plugins: [apiRoutes(env)],
  };
});
