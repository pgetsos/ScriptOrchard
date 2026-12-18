export function workspaceOrigin(address, allowInsecureHttp = false) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw Error("Invalid appUrl. Use a full workspace origin.");
  }
  if (
    url.username ||
    url.password ||
    url.href !== url.origin + "/" ||
    !["http:", "https:"].includes(url.protocol)
  ) {
    throw Error(
      "Choose an HTTP or HTTPS origin without a path or credentials.",
    );
  }
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    allowInsecureHttp !== true
  ) {
    throw Error(
      "HTTP is limited to loopback by default. Use HTTPS, SSH or explicitly enable allowInsecureHttp.",
    );
  }
  return url;
}
