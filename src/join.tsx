import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "./styles.css";
import "./next.css";
import "./ui.css";
import "./book.css";
import { JoinPage } from "./JoinPage";
import { applyTone } from "./tone";

applyTone();
createRoot(document.getElementById("root")!).render(<JoinPage />);
