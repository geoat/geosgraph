export default {
  fetch(request, env) {
    const url = new URL(request.url);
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
