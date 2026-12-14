import { createServer } from "node:http";
import { createHTTPHandler } from "@trpc/server/adapters/standalone";
import { env } from "./env.js";
import { appRouter } from "./router.js";

const trpcHandler = createHTTPHandler({ router: appRouter, basePath: "/trpc/" });

createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "api-gateway" }));
    return;
  }
  trpcHandler(req, res);
}).listen(env.PORT, () => {
  console.info(`api-gateway listening on :${env.PORT.toString()}`);
});
