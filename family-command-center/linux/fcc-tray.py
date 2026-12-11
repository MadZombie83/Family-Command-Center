#!/usr/bin/env python3
"""Native tray and server controls for the Linux desktop packages.

The heavy lifting lives in Node's supervisor. This process is deliberately
small: it shows the icon, opens the web UI, and forwards Start/Stop/Restart to
the loopback-only control endpoint. It never reads a config file or asks for a
terminal.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request

try:
    import gi

    gi.require_version("Gtk", "3.0")
    from gi.repository import GLib, Gtk
except Exception as exc:  # pragma: no cover - depends on the host desktop
    print(f"Tray unavailable: {exc}", file=sys.stderr)
    raise SystemExit(0)

APPINDICATOR = None
try:
    gi.require_version("AyatanaAppIndicator3", "0.1")
    from gi.repository import AyatanaAppIndicator3 as APPINDICATOR  # type: ignore
except Exception:
    try:
        gi.require_version("AppIndicator3", "0.1")
        from gi.repository import AppIndicator3 as APPINDICATOR  # type: ignore
    except Exception:
        APPINDICATOR = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--control-port", type=int, default=8124)
    parser.add_argument("--url", default="")
    parser.add_argument("--icon", default="")
    return parser.parse_args()


ARGS = parse_args()
DATA = pathlib.Path(ARGS.data_dir)
DATA.mkdir(parents=True, exist_ok=True)
# One tray per data directory, even if the launcher is clicked several times.
_LOCK = open(DATA / "tray.lock", "w")
try:
    import fcntl
    fcntl.flock(_LOCK.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
except OSError:
    raise SystemExit(0)
TOKEN_FILE = DATA / "control.token"
LOCK_FILE = DATA / "tray.lock"
ICON = ARGS.icon
APP_URL = ARGS.url or "http://localhost:8123"


def read_token() -> str:
    try:
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def control(action: str, timeout: float = 35.0) -> dict:
    token = read_token()
    if not token:
        raise RuntimeError("The server manager is not running yet.")
    request = urllib.request.Request(
        f"http://127.0.0.1:{ARGS.control_port}/{action}",
        method="POST",
        headers={"x-fcc-control-token": token},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8") or "{}")


def status() -> dict:
    token = read_token()
    if not token:
        return {"available": False, "state": "stopped", "health": False}
    request = urllib.request.Request(
        f"http://127.0.0.1:{ARGS.control_port}/status",
        headers={"x-fcc-control-token": token},
    )
    try:
        with urllib.request.urlopen(request, timeout=1.5) as response:
            return json.loads(response.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, OSError, ValueError):
        return {"available": False, "state": "stopped", "health": False}


def notify(message: str) -> None:
    try:
        subprocess.run(["notify-send", "Family Command Center", message], check=False, timeout=3)
    except Exception:
        pass


def open_url(url: str) -> None:
    try:
        subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        notify(f"Open {url} in a browser.")


class Tray:
    def __init__(self) -> None:
        self.status_item = Gtk.MenuItem(label="Checking server…")
        self.status_item.set_sensitive(False)
        self.open_item = Gtk.MenuItem(label="Open Family Command Center")
        self.open_item.connect("activate", lambda _item: open_url(APP_URL))
        self.settings_item = Gtk.MenuItem(label="Server & Caddy settings…")
        self.settings_item.connect("activate", lambda _item: open_url(f"{APP_URL.rstrip('/')}/settings/network"))
        self.start_item = Gtk.MenuItem(label="Start server")
        self.start_item.connect("activate", lambda _item: self.action("start"))
        self.stop_item = Gtk.MenuItem(label="Stop server")
        self.stop_item.connect("activate", lambda _item: self.action("stop"))
        self.restart_item = Gtk.MenuItem(label="Restart server")
        self.restart_item.connect("activate", lambda _item: self.action("restart"))
        self.close_item = Gtk.MenuItem(label="Close tray (server keeps running)")
        self.close_item.connect("activate", lambda _item: Gtk.main_quit())
        self.quit_item = Gtk.MenuItem(label="Stop server and close tray")
        self.quit_item.connect("activate", self.quit_all)

        menu = Gtk.Menu()
        for item in (
            self.open_item,
            self.settings_item,
            Gtk.SeparatorMenuItem(),
            self.status_item,
            self.start_item,
            self.stop_item,
            self.restart_item,
            Gtk.SeparatorMenuItem(),
            self.close_item,
            self.quit_item,
        ):
            menu.append(item)
        menu.show_all()
        self.menu = menu

        self.indicator = None
        self.gtk_icon = None
        if APPINDICATOR is not None:
            try:
                self.indicator = APPINDICATOR.Indicator.new(
                    "family-command-center",
                    "family-command-center",
                    APPINDICATOR.IndicatorCategory.APPLICATION_STATUS,
                )
                if ICON:
                    self.indicator.set_icon_theme_path(str(pathlib.Path(ICON).parent))
                    self.indicator.set_icon_full(pathlib.Path(ICON).stem, "Family Command Center")
                self.indicator.set_status(APPINDICATOR.IndicatorStatus.ACTIVE)
                self.indicator.set_menu(self.menu)
            except Exception as exc:
                print(f"AppIndicator unavailable: {exc}", file=sys.stderr)
                self.indicator = None
        if self.indicator is None:
            self.gtk_icon = Gtk.StatusIcon()
            if ICON and pathlib.Path(ICON).exists():
                self.gtk_icon.set_from_file(ICON)
            else:
                self.gtk_icon.set_from_icon_name("applications-internet")
            self.gtk_icon.set_tooltip_text("Family Command Center")
            self.gtk_icon.set_visible(True)
            self.gtk_icon.connect("popup-menu", self.popup)
            self.gtk_icon.connect("activate", lambda _icon: open_url(APP_URL))

        self.refresh()
        GLib.timeout_add_seconds(5, self.refresh)

    def popup(self, _icon, button, activate_time) -> None:
        self.menu.popup(None, None, None, None, button, activate_time)

    def refresh(self) -> bool:
        if (DATA / "tray.quit").exists():
            try:
                (DATA / "tray.quit").unlink()
            except OSError:
                pass
            Gtk.main_quit()
            return False
        try:
            state = status()
        except Exception:
            state = {"available": False, "state": "stopped", "health": False}
        running = bool(state.get("health"))
        state_name = state.get("state") or "stopped"
        label = "Server: running" if running else f"Server: {state_name}"
        self.status_item.set_label(label)
        self.start_item.set_sensitive(state.get("available", False) and not running)
        self.stop_item.set_sensitive(state.get("available", False) and running)
        self.restart_item.set_sensitive(state.get("available", False) and running)
        return True

    def action(self, action: str) -> None:
        try:
            result = control(action)
            if not result.get("ok", True):
                notify(f"The server manager could not {action} the server.")
            else:
                notify({
                    "start": "Starting the household server…",
                    "stop": "Stopping the household server…",
                    "restart": "Restarting the household server…",
                }.get(action, action))
        except Exception as exc:
            notify(str(exc))
        GLib.timeout_add(1200, self.refresh)

    def quit_all(self) -> None:
        try:
            control("shutdown", timeout=5)
        except Exception:
            pass
        Gtk.main_quit()


def main() -> int:
    if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return 0
    Tray()
    Gtk.main()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
