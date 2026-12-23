// The secret part of a link, which comes after the # so that no server or
// other site ever sees it. The page takes it out of the address at once and
// keeps it for this tab until it has been used: a telephone may load the page
// again while somebody looks up a passcode in another app.
export const isToken = (text: string) => /^[\w-]{43}$/.test(text);

export function linkToken(name: string, path: string) {
  function take() {
    const given = location.hash.slice(1);
    try {
      if (isToken(given)) sessionStorage.setItem(name, given);
      const token = sessionStorage.getItem(name) ?? "";
      if (isToken(given)) history.replaceState(null, "", path);
      return token;
    } catch {
      // Without storage the token has to stay where it is.
      return isToken(given) ? given : "";
    }
  }
  // Somebody pasted another link into the address bar of this tab.
  addEventListener("hashchange", () => {
    if (!isToken(location.hash.slice(1))) return;
    take();
    location.assign(path);
  });
  return {
    take,
    drop() {
      try {
        sessionStorage.removeItem(name);
      } catch {
        // Nothing was kept.
      }
    },
  };
}
