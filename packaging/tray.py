"""GTK tray frontend. The controller owns the server, update and file state."""
import os
import sys
import threading
import gi

gi.require_version("Gtk", "3.0")
from gi.repository import GLib, Gtk

def send(command):
    print(command, flush=True)

window = Gtk.Window(title="Script Orchard Desktop Bridge")
window.set_border_width(16)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
window.add(box)
menu = Gtk.Menu()
rows = {}

def item(key, title, command=None):
    if command:
        entry = Gtk.MenuItem(label=title)
        control = Gtk.Button(label=title)
    else:
        entry = Gtk.MenuItem(label=title)
        entry.set_sensitive(False)
        control = Gtk.Label(label=title, xalign=0, wrap=True, max_width_chars=55)
    if command:
        entry.connect("activate", lambda _: send(command))
        control.connect("clicked", lambda _: send(command))
    menu.append(entry)
    box.pack_start(control, False, False, 0)
    rows[key] = (entry, control)

for key in (0, 1, 2, 3, 10, 4, 9):
    item(key, "Script Orchard" if key == 0 else "")
item("pause", "Pause subscription prompts", "pause")
for key, label in (("open","Open workspace"), ("refresh","Refresh connections"),
                   ("settings","Edit bridge settings"), ("restart","Restart bridge")):
    item(key, label, key)
item(5, "Checking for updates…")
item("check", "Check for updates", "check")
item("update", "Update now", "update")
item("auto", "Install updates automatically", "auto")
item("quit", "Quit", "quit")
menu.show_all()
icon = os.path.abspath("app/dist/writer.svg")
window.set_icon_from_file(icon)
try:
    gi.require_version("AyatanaAppIndicator3", "0.1")
    from gi.repository import AyatanaAppIndicator3 as Indicator
    tray = Indicator.Indicator.new("script-orchard", icon, Indicator.IndicatorCategory.APPLICATION_STATUS)
    tray.set_menu(menu)
    tray.set_status(Indicator.IndicatorStatus.ACTIVE)
    tray.connect("connection-changed", lambda _, connected: window.hide() if connected else window.show_all())
    if not tray.get_connected():
        window.show_all()
except (ImportError, ValueError, AttributeError):
    tray = Gtk.StatusIcon.new_from_file(icon)
    tray.set_tooltip_text("Script Orchard Desktop Bridge")
    tray.connect("popup-menu", lambda _, button, time: menu.popup(None,None,None,None,button,time))
    tray.connect("activate", lambda _: send("open"))
    tray.connect("notify::embedded", lambda obj, _: window.hide() if obj.is_embedded() else window.show_all())
    if not tray.is_embedded():
        window.show_all()

def update(data):
    for key in (0, 1, 2, 3, 4, 5, 9, 10):
        for widget in rows[key]:
            widget.set_label(data[key])
            widget.set_visible(bool(data[key]))
    for widget in rows["update"]:
        widget.set_sensitive(data[6] == "yes")
    for widget in rows["open"]:
        widget.set_sensitive(bool(data[8]))
    for widget in rows["pause"]:
        widget.set_label("Resume subscription prompts" if data[11] == "yes" else "Pause subscription prompts")
        widget.set_sensitive(bool(data[10]))
    for widget in rows["auto"]:
        widget.set_label(("✓ " if data[7] == "yes" else "") + "Install updates automatically")
    return False

def listen():
    for line in sys.stdin:
        data = line.rstrip("\n").split("\t")
        if len(data) == 12:
            GLib.idle_add(update,data)
    GLib.idle_add(Gtk.main_quit)

window.connect("delete-event", lambda *_: send("quit") or True)
threading.Thread(target=listen,daemon=True).start()
Gtk.main()
