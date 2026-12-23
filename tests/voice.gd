# Run in a temporary project with the extracted add-on:
# godot --headless --script voice.gd
# Checks that recordings exported beside game.json load and play.
extends SceneTree

var failures := 0

func check(ok: bool, what: String) -> void:
    print(("PASS " if ok else "FAIL ") + what)
    if not ok:
        failures += 1

func _init() -> void:
    var dir := "user://voice-" + str(OS.get_process_id())
    DirAccess.make_dir_recursive_absolute(dir + "/vo")
    # Half a second of 16-bit mono tone, as the browser export writes it.
    var samples := PackedByteArray()
    samples.resize(22050)
    for i in range(11025):
        samples.encode_s16(i * 2, int(8000 * sin(i / 10.0)))
    var wav := AudioStreamWAV.new()
    wav.format = AudioStreamWAV.FORMAT_16_BITS
    wav.mix_rate = 22050
    wav.data = samples
    wav.save_to_wav(dir + "/vo/a.default.wav")
    var choice := {"id": "a1", "text": "", "target": "b", "auto": true, "consequence": "", "quest": "", "conditions": [], "effects": [], "translations": {}}
    var game := {"version": 1, "variables": [], "quests": [], "lines": [
        {"id": "a", "entry": "dock", "speaker": "Nell", "text": "Hello", "translations": {"el": "Γεια"}, "choices": [choice],
            "audio": "vo/a.default.wav", "takes": {"": {"audio": "vo/a.default.wav", "script": "Hello", "speaker": "Nell"}}},
        {"id": "b", "speaker": "Ivo", "text": "Changed after recording", "translations": {}, "choices": [],
            "audio": "vo/a.default.wav", "takes": {"": {"audio": "vo/a.default.wav", "script": "Old words", "speaker": "Ivo"}}},
    ], "speakers": [{"id": "speaker:Nell", "text": "Nell", "translations": {"el": "Νελ"}}, 7]}
    var file := FileAccess.open(dir + "/game.json", FileAccess.WRITE)
    file.store_string(JSON.stringify(game))
    file.close()

    var runtime = preload("res://addons/script_orchard/script_orchard.gd").new()
    check(runtime.load_game(dir + "/game.json") and runtime.enter("dock"), "load and enter")
    var line: Dictionary = runtime.current()
    check(line.voice == dir + "/vo/a.default.wav", "voice resolves beside game.json")
    var stream: AudioStream = runtime.load_voice(line.audio)
    check(stream is AudioStreamWAV and absf(stream.get_length() - 0.5) < 0.01, "loads the recording")
    check(line.speaker_name == "Nell" and runtime.current("el").speaker_name == "Νελ" and runtime.current("el").speaker == "Nell", "speaker names follow the language")
    check(runtime.speaker_name("Ivo", "el") == "Ivo", "a name without a translation stays")
    check(runtime.current("el").voice == "", "a language without its own take stays silent")
    check(runtime.voice_path("../x.wav") == "" and runtime.voice_path("res://x.wav") == "", "rejects paths outside the story")
    check(runtime.load_voice("vo/none.wav") == null, "a missing file gives null")

    var player = preload("res://addons/script_orchard/player.gd").new()
    check(player.prepare("dock", {}, dir + "/game.json"), "player prepares")
    root.add_child(player)
    await process_frame
    check(player.voice.stream is AudioStreamWAV and player.voice.playing, "player plays the line")
    player.proceed()
    check(not player.voice.playing, "a stale take is not played")
    player.queue_free()
    print("DONE failures=", failures)
    quit(1 if failures else 0)
