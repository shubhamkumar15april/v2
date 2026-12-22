// Worker entry for FORGE_RENDER_MODE=static (wrangler.static.jsonc "main"): the exported site from `out/` plus the
// Forge edge proxy for `/api/*` (worker/edge-proxy.ts).
import { createEdgeWorker } from "./edge-proxy.ts";
import { staticSite } from "./static-site.ts";

export default createEdgeWorker(staticSite);
