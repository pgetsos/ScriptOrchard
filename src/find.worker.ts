self.onmessage = ({ data }) => {
  try {
    const pattern = data.regex ? new RegExp(data.pattern, "iu") : null;
    const hits: number[] = [];
    data.corpus.forEach((v: string | null, i: number) => {
      if (
        v &&
        (pattern
          ? pattern.test(v)
          : v.toLowerCase().includes(data.pattern.toLowerCase()))
      )
        hits.push(i);
    });
    self.postMessage({ hits, message: hits.length + " matches" });
  } catch {
    self.postMessage({ hits: [], message: "Invalid expression." });
  }
};
export {};
