import type { Download } from "@playwright/test";

/** The name a file is saved with. Some builds of WebKit write "_" for a space. */
export const savedName = (file: Download) =>
  file.suggestedFilename().replaceAll("_", " ");
