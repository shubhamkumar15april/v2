// Worker entry (wrangler.jsonc "main"). Wraps the handler that `npm run cf:build` generates in .open-next/ with the
// Forge edge proxy (worker/edge-proxy.ts). Re-exports OpenNext's named exports (Durable Object classes, if any).
import openNext from "../.open-next/worker.js";
import { createEdgeWorker } from "./edge-proxy.ts";
import { runSchedule } from "./scheduled.ts";

export * from "../.open-next/worker.js";

const worker = {
  ...createEdgeWorker(openNext),
  scheduled: (_event, env, ctx) => runSchedule(openNext, env, ctx),
};

export default worker;
