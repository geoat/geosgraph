export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (
      url.pathname.replace(/\/$/, "") ===
      "/articles/christmas-in-the-netherlands/ml"
    ) {
      const target = new URL(
        "https://geosgraph.org/2026/christmas-netherlands/ml",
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
    return env.ASSETS.fetch(request);
  },
};
