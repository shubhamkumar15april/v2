// Worker entry (wrangler.jsonc "main"). Wraps the handler that `npm run cf:build` generates in .open-next/ with the
// Forge edge proxy (worker/edge-proxy.ts). Re-exports OpenNext's named exports (Durable Object classes, if any).
import openNext from "../.open-next/worker.js";
import { createEdgeWorker } from "./edge-proxy.ts";

export * from "../.open-next/worker.js";

export default createEdgeWorker(openNext);
