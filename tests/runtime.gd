# Run in a temporary project with the extracted add-on:
# godot --headless --script runtime.gd
extends SceneTree
var events := []

func write(game: Dictionary) -> String:
    var path := "res://runtime-" + str(OS.get_process_id()) + "-" + str(Time.get_ticks_usec()) + ".json"
    var file := FileAccess.open(path, FileAccess.WRITE)
    file.store_string(JSON.stringify(game))
    file.close()
    return path

func record(name: String) -> Callable:
    return func(a = null, b = null, c = null): events.append([name, a, b, c].filter(func(x): return x != null))

func _init():
    var runtime = preload("res://addons/script_orchard/script_orchard.gd").new()
    for name in ["line_started", "choice_made", "variable_changed", "quest_completed", "quest_failed", "conversation_ended"]:
        runtime.connect(name, record(name))
    var trust := {"id": "v1", "key": "trust", "title": "Trust", "kind": "Number", "initial": 0, "character": ""}
    var coins := {"id": "v2", "title": "Coins", "kind": "Number", "initial": 5, "character": ""}
    var quest := {"id": "q1", "key": "arrival", "title": "Arrival", "dependencies": [], "conditions": [], "effects": [{"variable": "v2", "op": "add", "value": 1}], "objectives": "", "requirements": "", "rewards": "Badge", "failure": []}
    var doomed := {"id": "q2", "key": "doomed", "title": "Doomed", "dependencies": [], "conditions": [], "effects": [], "objectives": "", "requirements": "", "rewards": "", "failure": [{"variable": "v1", "op": ">=", "value": 3}]}
    var choice := func(id, target, extra := {}):
        var c := {"id": id, "text": "", "target": target, "consequence": "", "quest": "", "conditions": [], "effects": [], "translations": {}}
        c.merge(extra, true)
        return c
    var lines := [
        {"id": "a", "entry": "tavern door", "speaker": "Nell", "text": "Hi", "choices": [choice.call("a1", "b", {"auto": true})], "translations": {}},
        {"id": "b", "speaker": "Ivo", "text": "Legacy", "choices": [choice.call("b1", "c", {"text": "Continue"})], "translations": {}},
        {"id": "c", "speaker": "Nell", "text": "Pick", "translations": {}, "choices": [
            choice.call("c1", "d", {"text": "Either", "conditions": [{"any": [{"variable": "v1", "op": ">=", "value": 2}, {"variable": "v2", "op": "=", "value": 5}]}], "effects": [{"variable": "v1", "op": "add", "value": 1}]}),
            choice.call("c2", "", {"text": "Finish", "quest": "q1"})]},
        {"id": "d", "speaker": "Ivo", "text": "End", "choices": [], "translations": {}},
    ]
    var game := {"version": 1, "revision": "abc123", "lines": lines, "variables": [trust, coins], "quests": [quest, doomed]}
    var path := write(game)
    assert(runtime.load_game(path) and runtime.last_error == "")
    assert(events.is_empty())
    assert(runtime.begin("tavern door"))
    assert(events[-1] == ["line_started", "a"])
    var now: Dictionary = runtime.current()
    assert(now.auto and now.choices.is_empty() and not now.ending)
    assert(runtime.advance() and runtime.current().id == "b")
    assert(runtime.current().auto and runtime.advance())
    # OR group: coins = 5 satisfies the second alternative.
    now = runtime.current()
    assert(not now.auto and now.choices.size() == 2)
    assert(not runtime.advance() and runtime.last_error != "")
    events.clear()
    assert(runtime.choose("c1"))
    assert(events[0] == ["choice_made", "c1", "c"])
    assert(events[1] == ["variable_changed", "trust", 0.0, 1.0])
    assert(events[-1] == ["line_started", "d"])
    assert(runtime.current().ending and runtime.advance() and runtime.current().is_empty())
    assert(events[-1] == ["conversation_ended", "d"])
    # Typed state API by key or ID, with failure rules applied by setters.
    assert(runtime.get_var("trust") == 1.0 and runtime.get_var("v1") == 1.0)
    events.clear()
    assert(runtime.add_var("trust", 2) and runtime.get_var("trust") == 3.0)
    assert(events[0] == ["variable_changed", "trust", 1.0, 3.0] and events[1] == ["quest_failed", "doomed"])
    assert(runtime.is_quest_failed("doomed") and runtime.quest_state("q2") == "failed")
    assert(runtime.quest_state("arrival") == "open" and runtime.quest_state("nope") == "")
    assert(not runtime.set_var("missing", 1) and runtime.last_error.contains("missing"))
    assert(runtime.set_var("v2", 7) and runtime.get_var("v2") == 7.0)
    # Choosing a quest completion emits quest_completed and ends the conversation.
    assert(runtime.enter("c"))
    events.clear()
    assert(runtime.choose("c2") and runtime.is_quest_done("arrival"))
    assert(["quest_completed", "arrival"] in events and events[-1] == ["conversation_ended", "c"])
    assert(runtime.get_var("v2") == 8.0)
    # Saves carry a format and the export revision and survive content patches.
    assert(runtime.enter("c"))
    var save: Dictionary = runtime.snapshot()
    assert(save.format == 1 and save.revision == "abc123")
    lines.remove_at(2)
    lines[1].choices[0].target = "d"
    game.variables.append({"id": "v3", "key": "fame", "title": "Fame", "kind": "Number", "initial": 4, "character": ""})
    game.quests.remove_at(0)
    var patched := write(game)
    assert(runtime.load_game(patched))
    save.values["ghost"] = 9
    assert(runtime.restore(save))
    assert(runtime.at == "" and runtime.get_var("fame") == 4.0 and runtime.get_var("trust") == 3.0)
    assert(runtime.is_quest_failed("doomed") and not runtime.values.has("ghost"))
    assert(not runtime.restore({"values": {"v1": "x"}, "done": [], "failed": [], "at": ""}))
    assert(not runtime.restore({"values": {}, "done": [], "failed": [], "at": "", "format": 99}))
    assert(not runtime.restore({"values": [], "done": [], "failed": []}))
    # 0.1 + 0.2 is 0.3 for a writer, whatever binary numbers make of it.
    for step in [["=", true], ["!=", false], ["<", false], ["<=", true], [">", false], [">=", true]]:
        runtime.values = {"n": 0.1 + 0.2}
        assert(runtime._meets([{"variable": "n", "op": step[0], "value": 0.3}]) == step[1])
    runtime.values = {"n": 1000000.0}
    assert(not runtime._meets([{"variable": "n", "op": "=", "value": 1000001}]))
    assert(runtime._meets([{"variable": "n", "op": "<", "value": 1000001}]))
    # Duplicate start names explain why the file was rejected.
    game.lines[1]["entry"] = " tavern door "
    assert(not runtime.load_game(write(game)) and runtime.last_error.contains("tavern door"))
    var player = load("res://addons/script_orchard/player.gd").new()
    assert(not player.allow_leave)
    player.free()
    for file in DirAccess.get_files_at("res://"):
        if file.begins_with("runtime-"):
            DirAccess.remove_absolute(ProjectSettings.globalize_path("res://" + file))
    print("PASS runtime state, saves, handoffs and OR conditions")
    quit()
