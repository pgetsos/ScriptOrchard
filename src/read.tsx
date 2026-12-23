import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "./styles.css";
import "./book.css";
import { start } from "./visit";
import { BookPage } from "./BookPage";
import { languageReady } from "./languages";
import { applyTone } from "./tone";

applyTone();
void start();
void languageReady.then(() =>
  createRoot(document.getElementById("root")!).render(<BookPage />),
);
