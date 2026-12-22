// A short name for the browser or app behind a session, such as "Firefox on
// Windows". It helps people recognise their devices and decides nothing.
const browsers: [RegExp, string][] = [
  [/\bElectron\//, "Script Orchard Desktop"],
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\b(?:OPR|Opera)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:HeadlessChrome|Chrome|CriOS|Chromium)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const systems: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b|\bMacintosh\b/, "Mac"],
  [/\bLinux\b/, "Linux"],
];
export function deviceName(userAgent = "") {
  const agent = userAgent.slice(0, 500);
  // The Desktop Bridge signs in from Node on behalf of its browser.
  if (/^node\b/i.test(agent)) return "Desktop Bridge";
  const find = (list: [RegExp, string][]) =>
    list.find(([pattern]) => pattern.test(agent))?.[1];
  const browser = find(browsers),
    system = find(systems);
  return browser
    ? browser + (system ? " on " + system : "")
    : system
      ? "Browser on " + system
      : "Another app";
}
