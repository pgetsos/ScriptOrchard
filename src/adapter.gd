# SPDX-License-Identifier: AGPL-3.0-only
extends RefCounted

static var runtime = preload("script_orchard.gd").new()
static var loaded := false

static func start(key: String) -> bool:
    if not loaded:
        loaded = runtime.load_game("res://script_orchard_generated/game.json")
    return loaded and runtime.entry_points.has(key) and runtime.enter(key)

static func lookup(key: String, fallback: String, field := "text") -> String:
    if not start(key): return fallback
    var value: String = runtime.current(TranslationServer.get_locale().get_slice("_", 0)).get(field, "")
    return value if value != "" else fallback
