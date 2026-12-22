// What the editor may ask the window for. Everything else is refused before
// any of it reaches a file, a dialog or another program.
const { win32, isAbsolute } = require("node:path");
const policy = require("./policy.json");

const text =
  (most = 256) =>
  (value) =>
    typeof value === "string" && value.length > 0 && value.length <= most;
const oneOf =
  (...values) =>
  (value) =>
    values.includes(value);
const optional = (check) => (value) => value === undefined || check(value);
const object = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const yesOrNo = (value) => typeof value === "boolean";
const projects = (value) =>
  Array.isArray(value) &&
  value.length <= 10000 &&
  value.every((p) => object(p) && text()(p.id));

const requests = {
  archive: [oneOf("export", "restore", "move")],
  bind: [text(), text()],
  cancelIncoming: [],
  configure: [object],
  diagnostics: [],
  drafts: [],
  exportKey: [],
  filePhrase: [],
  getUpdate: [text()],
  godot: [optional(oneOf("choose", "forget"))],
  hosted: [text(2048)],
  import: [optional(yesOrNo)],
  install: [yesOrNo],
  jobDone: [],
  journal: [text(), optional(object)],
  linked: [text()],
  location: [optional(oneOf("choose", "default"))],
  protect: [],
  settings: [],
  showBackups: [],
  startup: [oneOf(...Object.keys(policy.startup))],
  updates: [optional((value) => value === "check" || yesOrNo(value))],
  visit: [text(), projects],
  writeBack: [text(), (value) => value instanceof Uint8Array],
};
function checkRequest(action, args) {
  const checks = Object.hasOwn(requests, action) && requests[action];
  if (
    !checks ||
    args.length > checks.length ||
    !checks.every((check, i) => check(args[i]))
  )
    throw Error("Invalid desktop request.");
}
/**
 * Opening \\server\share, or //server/share, would send this person's Windows
 * sign-in to that server, so only files on this computer qualify.
 */
const localFile = (path, extensions = policy.extensions) =>
  typeof path === "string" &&
  isAbsolute(path) &&
  !/^[\\/]{2}/.test(path) &&
  !/^[\\/]{2}/.test(win32.normalize(path)) &&
  extensions.some((ext) => path.toLowerCase().endsWith("." + ext));
module.exports = { requests, checkRequest, localFile };
