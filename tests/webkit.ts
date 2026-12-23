/**
 * WebKit explains the opener policy each time a page loads. Nothing here needs
 * shared memory, which is all that the missing header would bring.
 */
export const isolationHint = (browserName: string, message: string) =>
  browserName === "webkit" &&
  (message.startsWith(
    "This document is not cross-origin isolated because the Cross-Origin-Embedder-Policy header is missing",
  ) ||
    // Parts name the code they share, which can have run by then. Pages that
    // load ahead on a busy computer also take longer than WebKit expects.
    /^The resource \S+\/assets\/\S+\.js was preloaded using link preload but not used within a few seconds/.test(
      message,
    ));
