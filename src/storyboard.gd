# SPDX-License-Identifier: AGPL-3.0-only
# Standalone Script Orchard Storyboard v1 reader. No media or game code is executed.
extends RefCounted

signal shot_started(uid: String, line_id: String, actor_id: String)
signal direction(uid: String, instructions: Dictionary)
signal finished

var _shots := {}
var _first := ""
var _at := ""

func load_book(path: String) -> bool:
    if not FileAccess.file_exists(path):
        return false
    return load_data(JSON.parse_string(FileAccess.get_file_as_string(path)))

func _wording(row: Dictionary) -> bool:
    var versions = row.get("translations", {})
    if not versions is Dictionary:
        return false
    for v in versions.values():
        if not v is Dictionary or not v.get("text", "") is String or not v.get("speaker", "") is String:
            return false
    return true

func load_data(data: Variant) -> bool:
    if not data is Dictionary or data.get("version") != 1 or not data.get("shots") is Array or data.shots.is_empty():
        return false
    var index := {}
    for item in data.shots:
        if not item is Dictionary or not _wording(item):
            return false
        for field in ["uid","speaker","text","orchardCharacter","orchardLine","go"]:
            if not item.get(field, "") is String:
                return false
        if item.get("uid", "").strip_edges() == "" or item.uid == "END" or index.has(item.uid):
            return false
        if not item.get("routes", []) is Array or not item.get("orchardDirection", {}) is Dictionary:
            return false
        index[item.uid] = item.duplicate(true)
    for i in data.shots.size():
        var shot: Dictionary = index[data.shots[i].uid]
        if shot.get("go", "") == "":
            shot.go = data.shots[i + 1].uid if i + 1 < data.shots.size() else "END"
        if shot.go != "END" and not index.has(shot.go):
            return false
        var ids := {}
        for route in shot.get("routes", []):
            if not route is Dictionary or not route.get("label") is String or not _wording(route):
                return false
            if route.get("flag", "") != "" or route.get("equals", "") != "":
                return false
            if not route.get("dest") is String or (route.dest != "END" and not index.has(route.dest)):
                return false
            var key = route.get("loc_id", "")
            if not key is String:
                return false
            if key == "":
                key = "route_" + str(ids.size())
            if ids.has(key):
                return false
            ids[key] = true
            route.loc_id = key
    _shots = index
    _first = data.shots[0].uid
    return begin()

func begin(uid := "") -> bool:
    return _enter(_first if uid == "" else uid)

func _enter(uid: String) -> bool:
    if uid == "END":
        _at = ""
        finished.emit()
        return true
    if not _shots.has(uid):
        return false
    _at = uid
    var shot: Dictionary = _shots[uid]
    shot_started.emit(uid, shot.get("orchardLine", ""), shot.get("orchardCharacter", ""))
    if uid == _at:
        direction.emit(uid, shot.get("orchardDirection", {}).duplicate(true))
    return true

func _translated(row: Dictionary, locale: String, field: String, fallback: String) -> String:
    var variants: Dictionary = row.get("translations", {})
    var code := locale.replace("-", "_")
    for key in [code, code.get_slice("_", 0)]:
        var value: String = variants.get(key, {}).get(field, "")
        if value.strip_edges() != "":
            return value
    return fallback

func current(locale := "") -> Dictionary:
    if _at == "":
        return {}
    var shot: Dictionary = _shots[_at].duplicate(true)
    for field in ["text", "speaker"]:
        shot[field] = _translated(shot, locale, field, shot.get(field, ""))
    for route in shot.get("routes", []):
        route.label = _translated(route, locale, "text", route.label)
    return shot

func choose(id: String) -> bool:
    if _at == "":
        return false
    for route in _shots[_at].get("routes", []):
        if route.loc_id == id:
            return _enter(route.dest)
    return false

func advance() -> bool:
    if _at == "" or not _shots[_at].get("routes", []).is_empty():
        return false
    return _enter(_shots[_at].go)
