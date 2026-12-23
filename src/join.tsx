import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "./styles.css";
import "./book.css";
import { JoinPage } from "./JoinPage";
import { languageReady } from "./languages";
import { applyTone } from "./tone";

applyTone();
void languageReady.then(() =>
  createRoot(document.getElementById("root")!).render(<JoinPage />),
);
