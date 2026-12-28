import { WorkerEntrypoint } from "cloudflare:workers";
import { productionUsageRequest } from "./audio-usage.mjs";

export { default, ReadCounts } from "./worker.mjs";

// A named entrypoint is reachable only through a Cloudflare service binding.
// It exposes the quota ledger alone, never article, session or statistics data.
export class ChirpLedger extends WorkerEntrypoint {
  async fetch(request) {
    if (request.method !== "POST" || this.env.IS_PREVIEW === "1")
      return new Response(null, { status: 403 });
    const data = await request.json().catch(() => null);
    if (
      !["summary", "begin", "confirmed", "rejected", "import-legacy"].includes(
        data?.action,
      )
    )
      return new Response(null, { status: 400 });
    return productionUsageRequest(this.env, data.action, data);
  }
}
