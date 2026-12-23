import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "./styles.css";
import "./next.css";
import "./ui.css";
import "./book.css";
import { start } from "./visit";
import { BookPage } from "./BookPage";
import { applyTone } from "./tone";

applyTone();
void start();
createRoot(document.getElementById("root")!).render(<BookPage />);
