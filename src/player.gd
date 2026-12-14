# SPDX-License-Identifier: AGPL-3.0-only
# Drop into a Control. Call prepare() before adding to the scene tree.
extends PanelContainer

signal finished(state: Dictionary)
signal cue(kind: String, value: String)

var story = preload("script_orchard.gd").new()
var locale := ""
var page_number := 0
var scroll: ScrollContainer
var content: VBoxContainer

func prepare(entry: String, state := {}, path := "res://script_orchard_generated/game.json") -> bool:
    if not story.load_game(path): return false
    if not state.is_empty() and not story.restore(state): return false
    if not story.entry_points.has(entry) or not story.enter(entry): return false
    locale = TranslationServer.get_locale().get_slice("_", 0)
    return true

func _ready():
    scroll = ScrollContainer.new()
    content = VBoxContainer.new()
    set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT, Control.PRESET_MODE_MINSIZE, 24)
    add_child(scroll)
    scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
    scroll.follow_focus = true
    content.size_flags_horizontal = SIZE_EXPAND_FILL
    content.add_theme_constant_override("separation", 10)
    scroll.add_child(content)
    render()

func note(text: String):
    if text.is_empty(): return
    var label := Label.new()
    label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    label.text = text
    content.add_child(label)

func action(text: String, callback: Callable) -> Button:
    var button := Button.new()
    button.text = text
    button.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    button.custom_minimum_size.y = 36
    button.pressed.connect(callback)
    content.add_child(button)
    return button

func render():
    page_number += 1
    for item in content.get_children():
        content.remove_child(item)
        item.queue_free()
    var line: Dictionary = story.current(locale)
    note(story.consequence)
    note(story.reward)
    note(line.get("speaker", ""))
    note(line.get("text", ""))
    var first: Button
    for option in line.get("choices", []):
        var button := action(option.text if option.text else "Continue", select.bind(option.id))
        if not first: first = button
    var close := action("Continue" if not first else "Leave", finish)
    if first: first.grab_focus()
    else: close.grab_focus()
    scroll.set_deferred("scroll_vertical", 0)
    for event in line.get("sequence", []):
        get_tree().create_timer(maxf(0.0, event.at)).timeout.connect(dispatch.bind(page_number, event))

func dispatch(page: int, event: Dictionary):
    if page_number != page or not is_inside_tree(): return
    cue.emit(event.kind, event.value)

func select(choice_id: String):
    if story.choose(choice_id): render()

func finish():
    page_number += 1
    finished.emit(story.snapshot())
    queue_free()
