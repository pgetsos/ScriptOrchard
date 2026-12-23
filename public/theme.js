// Runs before the page is drawn, so that a light theme never starts dark. The
// rest of the layout follows in src/desk.ts. It is a file of its own because
// the server allows no scripts inside the page.
(() => {
  let theme;
  try {
    theme = JSON.parse(localStorage.getItem("desk-v1") || "{}")?.theme;
  } catch {}
  if (theme === "System")
    theme = matchMedia("(prefers-color-scheme: dark)").matches
      ? "Midnight"
      : "Paper";
  if (theme === "Paper" || theme === "Forest")
    document.documentElement.dataset.theme = theme;
})();
