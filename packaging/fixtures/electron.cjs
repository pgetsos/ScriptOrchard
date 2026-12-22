// A stand-in for Electron, so that tests can run the real window code in plain
// Node.js. Windows are objects that remember what happened to them. It shows
// that the parts fit together, not that Electron itself behaves the same.
const { EventEmitter } = require("node:events");
const { join } = require("node:path");
const { ORCHARD_FAKE: folder } = process.env;
process.resourcesPath = join(folder, "resources");

const seen = { errors: [], shown: [], blocked: [] };
const app = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => true,
  enableSandbox() {},
  setAppUserModelId() {},
  getVersion: () => "9.9.9-rc.1",
  getPath: () => join(folder, "profile"),
  setPath() {},
  whenReady: async () => {},
  exit(code) {
    console.log("SEEN " + JSON.stringify({ ...seen, code }));
    process.exit(code);
  },
});
const handlers = {};
const ipcMain = Object.assign(new EventEmitter(), {
  handle: (name, fn) => (handlers[name] = fn),
});
const createSession = () =>
  Object.assign(new EventEmitter(), {
    webRequest: {
      onBeforeRequest: (fn) => (seen.filter = fn),
      onBeforeSendHeaders: (fn) => (seen.addHeaders = fn),
    },
    clearStorageData: async () => {},
    setPermissionCheckHandler() {},
    setPermissionRequestHandler() {},
    setSpellCheckerDictionaryDownloadURL: (url) => (seen.dictionaries = url),
  });
const session = { defaultSession: createSession() };
class BrowserWindow extends EventEmitter {
  static all = [];
  static getAllWindows = () => BrowserWindow.all;
  destroyed = false;
  constructor(options) {
    super();
    this.options = options;
    const mainFrame = { url: "" };
    this.webContents = Object.assign(new EventEmitter(), {
      mainFrame,
      session: session.defaultSession,
      setWindowOpenHandler() {},
      send() {},
    });
    BrowserWindow.all.push(this);
  }
  setMenu() {}
  maximize() {}
  isDestroyed = () => this.destroyed;
  isMaximized = () => false;
  getNormalBounds = () => ({ x: 0, y: 0, width: 1000, height: 800 });
  async loadURL(url) {
    this.webContents.mainFrame.url = url;
  }
  async loadFile(file, { hash } = {}) {
    this.webContents.mainFrame.url = "file://" + file + "#" + hash;
  }
  show() {
    const { url } = this.webContents.mainFrame;
    seen.shown.push(url.split("#")[1] || url);
    if (url.startsWith("http"))
      void require(process.env.ORCHARD_FAKE_STEPS)({
        editor: this,
        seen,
        electron: module.exports,
        request: (action, args = [], event = {}) =>
          handlers["orchard-desktop"](
            {
              sender: this.webContents,
              senderFrame: this.webContents.mainFrame,
              ...event,
            },
            action,
            ...args,
          ),
      }).catch((error) => {
        console.error(error);
        app.exit(3);
      });
  }
  close() {
    const event = { preventDefault: () => (event.stopped = true) };
    this.emit("close", event);
    if (!event.stopped) this.destroy();
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("closed");
    BrowserWindow.all = BrowserWindow.all.filter((w) => w !== this);
    if (!BrowserWindow.all.length) app.emit("window-all-closed");
  }
}
let menu;
const flat = (items) =>
  items.flatMap((item) => [item, ...flat(item.submenu || [])]);
const Menu = {
  buildFromTemplate: (items) => ({
    items,
    getMenuItemById: (id) => flat(items).find((item) => item.id === id),
  }),
  setApplicationMenu: (value) => (menu = value),
  getApplicationMenu: () => menu,
};
const dialog = {
  showErrorBox: (title, text) => seen.errors.push(title + ": " + text),
  showMessageBox: async () => ({ response: 0 }),
  showMessageBoxSync: () => 0,
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true }),
};
module.exports = {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme: { shouldUseDarkColors: false },
  Notification: { isSupported: () => false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (text) => Buffer.from(text).reverse(),
    decryptString: (data) => Buffer.from(data).reverse().toString(),
  },
  screen: {
    getAllDisplays: () => [
      { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    ],
  },
  session,
  shell: { openPath: async () => "" },
};
