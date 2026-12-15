# SPDX-License-Identifier: AGPL-3.0-only
# Script Orchard JSON v1. Use load_game(), current(locale), choose(id), begin().
extends RefCounted

var schedule := []
var failed := {}
var lines := {}
var quests := {}
var initial := {}
var values := {}
var completed := {}
var at := ""
var entry_points := {}
var variable_info := {}
var first := ""
var consequence := ""
var reward := ""

func load_game(path: String) -> bool:
    if not FileAccess.file_exists(path):
        return false
    var data = JSON.parse_string(FileAccess.get_file_as_string(path))
    if not data is Dictionary or data.get("version") != 1:
        return false
    for field in ["lines", "quests", "variables"]:
        if not data.get(field) is Array:
            return false
    if data.lines.is_empty():
        return false
    var new_entries := {}
    var new_lines := {}
    var new_quests := {}
    var new_values := {}
    for item in data.lines:
        if not item is Dictionary or not item.has("id") or not item.get("choices") is Array:
            return false
        if not item.id is String or item.id == "" or new_lines.has(item.id) or not item.get("entry", "") is String:
            return false
        var label: String = item.get("entry", "").strip_edges()
        if label:
            if new_entries.has(label): return false
            new_entries[label] = item.id
        new_lines[item.id] = item
    for item in data.quests:
        if not item is Dictionary or not item.has("id"):
            return false
        new_quests[item.id] = item
    for item in data.variables:
        if not item is Dictionary or not item.has("id") or not item.has("initial"):
            return false
        new_values[item.id] = item.initial
    schedule = data.get("schedule", [])
    lines = new_lines
    quests = new_quests
    initial = new_values
    entry_points = new_entries
    variable_info.clear()
    for variable in data.variables:
        variable_info[variable.id] = variable
    first = data.lines[0].id if entry_points.is_empty() else entry_points.values()[0]
    begin()
    return true

func begin(line_id := "") -> bool:
    var start := first if line_id.is_empty() else str(entry_points.get(line_id, line_id))
    if not lines.has(start):
        return false
    at = start
    values = initial.duplicate()
    completed.clear()
    failed.clear()
    _failures()
    reward = ""
    consequence = ""
    if not _meets(lines[start].get("requirements", [])):
        at = ""
        return false
    return true

func _meets(conditions: Array) -> bool:
    for condition in conditions:
        if not values.has(condition.variable):
            return false
        var a = values[condition.variable]
        var b = condition.value
        match condition.op:
            "=":
                if a != b: return false
            "!=":
                if a == b: return false
            "<":
                if a >= b: return false
            "<=":
                if a > b: return false
            ">":
                if a <= b: return false
            ">=":
                if a < b: return false
            _:
                return false
    return true

func _eligible(choice: Dictionary) -> bool:
    if not _allowed(choice): return false
    var prev := values
    values = prev.duplicate()
    for change in choice.effects + quests.get(choice.quest, {}).get("effects", []):
        if not values.has(change.variable):
            values = prev
            return false
        values[change.variable] = change.value + (values[change.variable] if change.op == "add" else 0)
    var ok := _meets(lines.get(choice.target, {}).get("requirements", []))
    values = prev
    return ok

func _allowed(choice: Dictionary) -> bool:
    if choice.target != "" and not lines.has(choice.target):
        return false
    if not _meets(choice.conditions):
        return false
    if choice.quest == "":
        return true
    if completed.has(choice.quest) or not quests.has(choice.quest):
        return false
    var quest = quests[choice.quest]
    if failed.has(choice.quest): return false
    for step in quest.get("steps", []):
        if not step.optional and not _meets(step.conditions): return false
    for dep in quest.dependencies:
        if not completed.has(dep):
            return false
    return _meets(quest.conditions)

# Game JSON uses BCP 47 tags. Godot normally supplies underscore-separated locales.
func _language(item: Dictionary, locale: String) -> String:
    if locale.is_empty(): return ""
    var translations: Dictionary = item.get("translations", {})
    var tag := locale.replace("_", "-").to_lower()
    for candidate in [tag, tag.get_slice("-", 0)]:
        for code in translations:
            if code.replace("_", "-").to_lower() == candidate and not str(translations[code]).strip_edges().is_empty():
                return code
    return ""

func _localized(item: Dictionary, locale: String) -> String:
    var code := _language(item, locale)
    return item.text if code.is_empty() else item.translations[code]

func current(locale := "") -> Dictionary:
    if not lines.has(at):
        return {}
    var line = lines[at]
    var options := []
    for option in line.choices:
        if _eligible(option):
            options.append({"id": option.id, "text": _localized(option, locale)})
    var code := _language(line, locale)
    var wording: String = line.text if code == "" else line.translations[code]
    var take: Dictionary = line.get("takes", {}).get(code, {})
    var audio: String = line.get("audio", "") if code == "" else take.get("audio", "")
    var stale: bool = not audio.is_empty() and (take.get("script") != wording or take.get("speaker") != line.speaker)
    return {"id": at, "speaker": line.speaker, "text": wording,
        "character": line.get("character", ""), "scene": line.get("scene", ""), "locale": code,
        "seconds": take.get("seconds", 0), "audio_stale": stale,
        "choices": options, "ending": line.choices.is_empty(),
        "sequence": line.get("sequence", []), "cue": line.get("cue", ""), "animation": line.get("animation", ""),
        "direction": line.get("direction", ""), "audio": audio, "emotion": line.get("emotion", "")}

func choose(choice_id: String) -> bool:
    if not lines.has(at):
        return false
    for option in lines[at].choices:
        if option.id != choice_id or not _eligible(option):
            continue
        var quest: Dictionary = quests.get(option.quest, {})
        var next := values.duplicate()
        for change in option.effects + quest.get("effects", []):
            if not next.has(change.variable):
                return false
            next[change.variable] = change.value + (next[change.variable] if change.op == "add" else 0)
        values = next
        reward = quest.get("rewards", "")
        consequence = option.consequence
        if not quest.is_empty():
            completed[option.quest] = true
        _failures()
        at = option.target
        return true
    return false

func inventory() -> Dictionary:
    var items := {}
    for key in variable_info:
        if variable_info[key].get("kind") == "Item" and values[key] > 0:
            items[key] = values[key]
    return items

func knows(character_id: String, fact_id: String) -> bool:
    var item: Dictionary = variable_info.get(fact_id, {})
    return item.get("kind") == "Knowledge" and item.get("character") == character_id and values.get(fact_id, 0) > 0

func _failures() -> void:
    for key in quests:
        var rules: Array = quests[key].get("failure", [])
        if not completed.has(key) and rules.size() and _meets(rules):
            failed[key] = true

func enter(key: String) -> bool:
    var dest: String = entry_points.get(key, key)
    if not lines.has(dest) or not _meets(lines[dest].get("requirements", [])): return false
    at = dest
    return true

func trigger(event: String) -> bool:
    for key in lines:
        if event != "" and lines[key].get("trigger") == event and enter(key): return true
    return false

func present(place: String, hour: int) -> Array:
    var result := []
    for slot in schedule:
        var active: bool = (hour >= slot.from and hour < slot.until) if slot.from < slot.until else (hour >= slot.from or hour < slot.until)
        if active and slot.place == place: result.append(slot)
    return result

func snapshot() -> Dictionary:
    return {"at": at, "values": values.duplicate(), "done": completed.keys(), "failed": failed.keys()}

func restore(data: Dictionary) -> bool:
    if not data.get("values") is Dictionary or not data.get("done") is Array or not data.get("failed") is Array: return false
    if data.get("at") != "" and not lines.has(data.get("at")): return false
    for key in initial:
        if typeof(data.values.get(key)) not in [TYPE_INT, TYPE_FLOAT]: return false
    for key in data.done + data.failed:
        if not quests.has(key) or (key in data.done and key in data.failed): return false
    at = data.at
    values = data.values.duplicate()
    completed.clear()
    failed.clear()
    for key in data.done: completed[key] = true
    for key in data.failed: failed[key] = true
    _failures()
    return true
