# SPDX-License-Identifier: AGPL-3.0-only
@tool
extends EditorPlugin

var chooser: EditorFileDialog
const MENU := "Import Script Orchard story…"

func _enter_tree():
    chooser = EditorFileDialog.new()
    chooser.access = EditorFileDialog.ACCESS_FILESYSTEM
    chooser.file_mode = EditorFileDialog.FILE_MODE_OPEN_FILE
    chooser.add_filter("*.json", "Script Orchard")
    chooser.file_selected.connect(import_story)
    get_editor_interface().get_base_control().add_child(chooser)
    add_tool_menu_item(MENU, func(): chooser.popup_centered_ratio(0.65))

func import_story(path: String):
    var runtime = preload("script_orchard.gd").new()
    if not runtime.load_game(path):
        push_error("Cannot import the Script Orchard story: " + runtime.last_error)
        return
    var dest := "res://script_orchard_generated"
    var output := dest + "/game.json"
    DirAccess.make_dir_recursive_absolute(dest)
    # Recordings go first, so game.json never names files still to come.
    var missing := PackedStringArray()
    var recordings := copy_recordings(runtime, dest, missing)
    if ProjectSettings.globalize_path(path) != ProjectSettings.globalize_path(output) and not replace_file(path, output):
        push_error("Cannot update Script Orchard story")
        return
    get_editor_interface().get_resource_filesystem().scan()
    print("Updated ", output, " (", runtime.lines.size(), " lines, ", recordings, " recordings)")
    if not missing.is_empty():
        var count := "1 recording is" if missing.size() == 1 else "%d recordings are" % missing.size()
        push_error("%s not beside the JSON file or cannot be copied, so earlier copies stay: %s. Extract the whole ZIP and import its game.json." % [count, ", ".join(missing)])

# Copy beside the target first. A full disk then never leaves half a file.
func replace_file(source: String, target: String) -> bool:
    var part := target + ".part"
    if DirAccess.copy_absolute(source, part) == OK and DirAccess.rename_absolute(part, target) == OK:
        return true
    DirAccess.remove_absolute(part)
    return false

# Recordings travel in vo/ beside game.json. Copy the ones the story names.
func copy_recordings(runtime, dest: String, missing: PackedStringArray) -> int:
    var done := {}
    for line in runtime.lines.values():
        var clips: Array = [line.get("audio", "")]
        for take in line.get("takes", {}).values():
            if take is Dictionary:
                clips.append(take.get("audio", ""))
        for clip in clips:
            if not clip is String or done.has(clip):
                continue
            var source: String = runtime.voice_path(clip)
            if source.is_empty():
                continue
            done[clip] = true
            var target := dest.path_join(clip)
            if ProjectSettings.globalize_path(source) == ProjectSettings.globalize_path(target):
                continue
            DirAccess.make_dir_recursive_absolute(target.get_base_dir())
            if not FileAccess.file_exists(source) or not replace_file(source, target):
                missing.append(clip)
                done.erase(clip)
    return done.size()

func _exit_tree():
    remove_tool_menu_item(MENU)
    chooser.queue_free()
