export function isAdminAudioPreview() {
  try {
    return (
      window.parent !== window &&
      window.parent.location.origin === window.location.origin &&
      window.parent.location.pathname.replace(/\/$/, "") === "/admin" &&
      new URLSearchParams(location.search).get("admin-audio-preview") === "1"
    );
  } catch {
    return false;
  }
}
