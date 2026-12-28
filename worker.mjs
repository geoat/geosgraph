import { statsRoute } from "./statistics.mjs";

export { ReadCounts } from "./statistics.mjs";
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (
      url.pathname.replace(/\/$/, "") ===
      "/articles/christmas-in-the-netherlands/ml"
    ) {
      const target = new URL(
        "/2026/christmas-netherlands/ml",
        env.IS_PREVIEW === "1" ? url.origin : "https://geosgraph.org",
      );
      target.search = url.search;
      return Response.redirect(target.href, 308);
    }
    if (
      url.hostname === "www.geosgraph.org" ||
      (url.hostname === "geosgraph.org" && url.protocol === "http:")
    ) {
      url.protocol = "https:";
      url.hostname = "geosgraph.org";
      url.port = "";
      return Response.redirect(url.href, 308);
    }
    if (
      [
        "/admin",
        "/admin/",
        "/api/stats",
        "/api/read",
        "/api/audio",
        "/api/admin-session",
      ].includes(url.pathname)
    )
      return statsRoute(request, env);
    return env.ASSETS.fetch(request);
  },
};
