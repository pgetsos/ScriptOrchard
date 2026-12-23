import { defineConfig } from "vite";

// The workspace, and the pages for people who come with a link.
export default defineConfig({
  build: { rollupOptions: { input: ["index.html", "read.html", "join.html"] } },
});
