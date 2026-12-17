/**
 * The only place the callback may send a browser. The origin comes from the
 * SITE_URL secret and the path is fixed, so nothing in a request can change it.
 */
export function parseSiteUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("SITE_URL isn't a valid address");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("SITE_URL must use https (http only for localhost)");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("SITE_URL must be an origin only, such as https://example.com");
  }
  return url.origin;
}
