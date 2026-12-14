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
        push_error("Choose a Script Orchard game export with dialogue.")
        return
    var dest := "res://script_orchard_generated"
    var output := dest + "/game.json"
    if path != ProjectSettings.globalize_path(output):
        DirAccess.make_dir_recursive_absolute(dest)
        if DirAccess.copy_absolute(path, output + ".part") != OK or DirAccess.rename_absolute(output + ".part", output) != OK:
            push_error("Cannot update Script Orchard story")
            return
    get_editor_interface().get_resource_filesystem().scan()
    print("Updated ", output, " (", runtime.lines.size(), " lines)")

func _exit_tree():
    remove_tool_menu_item(MENU)
    chooser.queue_free()
