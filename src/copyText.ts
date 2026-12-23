/** Copies plain text. Answers whether it worked. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  // The clipboard API is missing on plain http.
  const put = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener("copy", put, true);
  const copied = document.execCommand("copy");
  document.removeEventListener("copy", put, true);
  return copied;
}
