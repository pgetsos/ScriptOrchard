import { search } from "./find";

// Regular expressions run here so a slow pattern can be stopped.
self.onmessage = ({ data }) => {
  try {
    self.postMessage({
      ...search(data.list, data.query, data.options),
      error: "",
    });
  } catch {
    self.postMessage({ matches: [], total: 0, error: "Invalid expression." });
  }
};
