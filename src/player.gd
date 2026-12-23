# SPDX-License-Identifier: AGPL-3.0-only
# Drop into a Control. Call prepare() before adding to the scene tree.
extends PanelContainer

signal finished(state: Dictionary)
signal cue(kind: String, value: String)

## Offer a button that leaves the conversation while choices are showing.
@export var allow_leave := false
## Button captions. Each passes through tr(), so add them to your translations.
@export var next_label := "Next"
@export var close_label := "Close"
@export var leave_label := "Leave"
## Play the recording of each line when the export includes one.
@export var play_voice := true

var story = preload("script_orchard.gd").new()
var locale := ""
var page_number := 0
var scroll: ScrollContainer
var content: VBoxContainer
var voice: AudioStreamPlayer

func prepare(entry: String, state := {}, path := "res://script_orchard_generated/game.json") -> bool:
    if not story.load_game(path):
        push_error("Script Orchard: " + story.last_error)
        return false
    if not state.is_empty() and not story.restore(state):
        push_error("Script Orchard: " + story.last_error)
        return false
    if not story.entry_points.has(entry) or not story.enter(entry):
        push_warning("Script Orchard: cannot start \"" + entry + "\". " + story.last_error)
        return false
    locale = TranslationServer.get_locale()
    return true

func _ready() -> void:
    scroll = ScrollContainer.new()
    content = VBoxContainer.new()
    set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT, Control.PRESET_MODE_MINSIZE, 24)
    add_child(scroll)
    scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
    scroll.follow_focus = true
    content.size_flags_horizontal = SIZE_EXPAND_FILL
    content.add_theme_constant_override("separation", 10)
    scroll.add_child(content)
    voice = AudioStreamPlayer.new()
    add_child(voice)
    render()

func note(text: String) -> void:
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

func render() -> void:
    page_number += 1
    for item in content.get_children():
        content.remove_child(item)
        item.queue_free()
    var line: Dictionary = story.current(locale)
    note(story.consequence)
    note(story.reward)
    note(line.get("speaker_name", ""))
    note(line.get("text", ""))
    speak(line)
    var focus: Button
    for option in line.get("choices", []):
        var button := action(option.text if option.text else tr(next_label), select.bind(option.id))
        if not focus: focus = button
    if line.get("auto", false):
        # A handoff between NPC lines: the caption comes from the game UI.
        focus = action(tr(next_label), proceed)
    elif not focus:
        # An ending, the end of a branch or no available choice.
        focus = action(tr(close_label), close)
    elif allow_leave:
        action(tr(leave_label), finish)
    focus.grab_focus()
    scroll.set_deferred("scroll_vertical", 0)
    for event in line.get("sequence", []):
        get_tree().create_timer(maxf(0.0, event.at)).timeout.connect(dispatch.bind(page_number, event))

## Plays the line's recording unless its script changed after recording.
func speak(line: Dictionary) -> void:
    voice.stop()
    if not play_voice or line.get("audio_stale", false): return
    var stream: AudioStream = story.load_voice(line.get("audio", ""))
    if stream:
        voice.stream = stream
        voice.play()

func dispatch(page: int, event: Dictionary) -> void:
    if page_number != page or not is_inside_tree(): return
    cue.emit(event.kind, event.value)

func select(choice_id: String) -> void:
    if story.choose(choice_id): render()

func proceed() -> void:
    if story.advance(): render()

func close() -> void:
    if story.current().get("ending", false):
        story.advance()
    finish()

func finish() -> void:
    page_number += 1
    finished.emit(story.snapshot())
    queue_free()
