# Run in a temporary project with the extracted add-on and example.json from docs/storyboard-v1.md.
extends SceneTree
var events := []
func _init():
    var player = preload("res://addons/script_orchard/storyboard.gd").new()
    player.shot_started.connect(func(uid, line_id, actor): events.append([uid, line_id, actor]))
    player.direction.connect(func(uid, cues): events.append([uid, cues]))
    player.finished.connect(func(): events.append("done"))
    assert(player.load_book("res://example.json"))
    assert(player.current("fr-CA").text == "Tu attends ?")
    assert(player.current("fr").routes[0].label == "Attendre")
    assert(not player.choose("invalid") and not player.advance())
    assert(player.choose("choice_62"))
    assert(player.current("fr").text == "Here comes the train.")
    assert(player.advance() and player.current().is_empty())
    assert(events[0] == ["line_61", "a", ""] and events[-1] == "done")
    assert(player.begin() and player.choose("choice_64") and player.current().is_empty())
    var shot := {"uid":"one","orchardCharacter":"actor","orchardDirection":{"emotion":"curious"}}
    assert(player.load_data({"version":1,"shots":[shot,{"uid":"two"}]}))
    assert(events[-2][2] == "actor" and events[-1][1].emotion == "curious")
    assert(player.advance() and player.current().uid == "two")
    for invalid in [[shot,shot],[{"uid":"a","go":"missing"}],[{"uid":"a","routes":[{"label":"A","dest":"END","flag":"x"}]}],[{"uid":"a","translations":[1]}]]:
        assert(not player.load_data({"version":1,"shots":invalid}))
    assert(player.current().uid == "two")
    var runtime = preload("res://addons/script_orchard/script_orchard.gd").new()
    var row := {"id":"a","entry":"hello","speaker":"Nell","text":"Hello","scene":"s","character":"actor","choices":[],"audio":"source","translations":{"pt":"Olá","pt-BR":"Oi","fr":"Bonjour"},"takes":{"pt-BR":{"audio":"local","speaker":"Nell","script":"Oi","seconds":2}}}
    var game := {"version":1,"lines":[row],"variables":[],"quests":[]}
    var path := "res://fixture-" + str(OS.get_process_id()) + "-" + str(Time.get_ticks_usec()) + ".json"
    var file := FileAccess.open(path,FileAccess.WRITE)
    file.store_string(JSON.stringify(game))
    file.close()
    assert(runtime.load_game(path))
    assert(runtime.current("pt_BR").text == "Oi" and runtime.current("pt-br").audio == "local")
    assert(not runtime.current("pt_BR").audio_stale and runtime.current("pt_BR").seconds == 2)
    assert(runtime.current("pt_PT").text == "Olá" and runtime.current("pt_PT").audio == "")
    assert(runtime.current("fr_CA").text == "Bonjour" and runtime.current("es").audio == "source")
    assert(runtime.current().character == "actor" and runtime.current().scene == "s")
    runtime.lines.a.speaker = "Changed"
    assert(runtime.current("pt_BR").audio_stale)
    game.lines.append({"id":"b","entry":" hello ","choices":[]})
    file = FileAccess.open(path,FileAccess.WRITE)
    file.store_string(JSON.stringify(game))
    file.close()
    assert(not runtime.load_game(path) and runtime.current().id == "a")
    DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
    print("PASS regional dialogue and take selection")
    print("PASS storyboard SDK")
    quit()
