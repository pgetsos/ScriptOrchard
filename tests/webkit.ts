/**
 * WebKit explains the opener policy each time a page loads. Nothing here needs
 * shared memory, which is all that the missing header would bring.
 */
export const isolationHint = (browserName: string, message: string) =>
  browserName === "webkit" &&
  message.startsWith(
    "This document is not cross-origin isolated because the Cross-Origin-Embedder-Policy header is missing",
  );
