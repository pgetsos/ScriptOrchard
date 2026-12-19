const mode = location.hash.slice(1);
const creating = mode === "create";
const [first, again] = document.querySelectorAll("input");
document.querySelector("h1").textContent = creating
  ? "Protect your workspace key"
  : mode === "code"
    ? "Two-step sign-in"
    : "Unlock Script Orchard";
document.querySelector("p").textContent = creating
  ? "Choose a startup passphrase of at least 12 characters. Keep a recovery key somewhere safe. This protects your credentials, not the manuscript files."
  : mode === "code"
    ? "Enter your authenticator or recovery code."
    : "Enter your workspace passphrase to continue.";
again.hidden = !creating;
first.placeholder = mode === "code" ? "Code" : "Passphrase";
document.querySelector("button").onclick = () => window.close();
document.querySelector("form").onsubmit = (e) => {
  e.preventDefault();
  if (creating && (first.value.length < 12 || first.value !== again.value)) {
    document.querySelector("small").textContent =
      "Use 12 or more characters and match both entries.";
    return;
  }
  window.unlock(first.value);
};
