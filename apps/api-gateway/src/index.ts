import { createServer } from "node:http";
import { createHTTPHandler } from "@trpc/server/adapters/standalone";
import { closeScheduledEventPublisher } from "@dhoomdhaam/event-manager";
import { createContext } from "@api-gateway/context";
import { env } from "@api-gateway/env.js";
import { appRouter } from "@api-gateway/router";

const trpcHandler = createHTTPHandler({
  router: appRouter,
  basePath: "/trpc/",
  createContext,
});

const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "api-gateway" }));
    return;
  }
  trpcHandler(req, res);
});

server.listen(env.PORT, () => {
  console.info(`api-gateway listening on :${env.PORT.toString()}`);
});

function shutdown(signal: string): void {
  console.info(`api-gateway received ${signal}; shutting down`);
  server.close((error) => {
    if (error) {
      console.error("api-gateway failed to close its HTTP server", error);
      process.exitCode = 1;
    }
    void closeScheduledEventPublisher().catch((cause: unknown) => {
      console.error("api-gateway failed to close its event queue", cause);
      process.exitCode = 1;
    });
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
