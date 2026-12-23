// Runs the scripts of src/unity on what tests/unity.test.ts wrote to input.txt
// and writes what happened to output.txt, for the test to compare.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using ScriptOrchard;
using ScriptOrchard.Importing;
using UnityEditor;
using UnityEngine;

public static class Play
{
    static readonly StringBuilder Out = new StringBuilder();

    static void Say(string line)
    {
        Out.Append(line.Replace("\\", "\\\\").Replace("\n", "\\n")).Append('\n');
    }

    static string Number(double value)
    {
        return value.ToString("R", CultureInfo.InvariantCulture);
    }

    static void Show(StoryRunner runner)
    {
        var parts = new List<string>();
        parts.Add(runner.Current == null ? "-" : runner.Current.id);
        parts.Add(runner.CanContinue ? "next" : "stop");
        parts.Add(string.Join(",", runner.Choices().ConvertAll(choice => choice.id).ToArray()));
        foreach (Variable variable in runner.Story.variables) parts.Add(Number(runner.GetVariable(variable.id)));
        foreach (Quest quest in runner.Story.quests) parts.Add(runner.GetQuest(quest.id).ToString());
        Say(string.Join("|", parts.ToArray()));
    }

    public static int Main()
    {
        StoryRunner runner = null;
        Story story = null;
        string saved = "";
        foreach (string row in File.ReadAllLines("input.txt", Encoding.UTF8))
        {
            string[] part = row.Split('\t');
            switch (part[0])
            {
                case "story":
                    story = Story.FromJson(part[1]);
                    runner = new StoryRunner(story);
                    StoryRunner heard = runner;
                    runner.LineStarted += line => Say("started " + line.id + (heard.Current == line ? "" : " too early"));
                    runner.ChoiceMade += (choice, line) => Say("chose " + choice.id + " of " + line.id);
                    runner.VariableChanged += (variable, before, after) => Say("changed " + variable.id + " " + Number(before) + " " + Number(after));
                    runner.QuestCompleted += quest => Say("completed " + quest.id);
                    runner.QuestFailed += quest => Say("failed " + quest.id);
                    runner.ConversationEnded += line => Say("ended " + line.id);
                    break;
                case "bad":
                    try { Story.FromJson(part[1]); Say("accepted"); }
                    catch (FormatException problem) { Say(problem.Message); }
                    catch (ArgumentException) { Say("no JSON"); }
                    break;
                case "reset": runner.Reset(); break;
                case "begin": Say(runner.Begin(part[1]) ? "yes" : "no " + runner.Error); Show(runner); break;
                case "trigger": Say(runner.Trigger(part[1]) ? "yes" : "no"); Show(runner); break;
                case "choose": Say(runner.Choose(part[1]) ? "yes" : "no " + runner.Error); Show(runner); break;
                case "continue": Say(runner.Continue() ? "yes" : "no " + runner.Error); Show(runner); break;
                case "set": Say(runner.SetVariable(part[1], double.Parse(part[2], CultureInfo.InvariantCulture)) ? "yes" : "no"); Show(runner); break;
                case "add": Say(runner.AddToVariable(part[1], double.Parse(part[2], CultureInfo.InvariantCulture)) ? "yes" : "no"); break;
                case "quest": Say(runner.GetQuest(part[1]).ToString()); break;
                case "save": saved = runner.Save(); break;
                case "load": Say(runner.Load(part.Length > 1 ? part[1] : saved) ? "yes" : "no " + runner.Error); Show(runner); break;
                case "present":
                    Say(string.Join(",", runner.Present(part[1], double.Parse(part[2], CultureInfo.InvariantCulture)).ConvertAll(slot => slot.id).ToArray()));
                    break;
                case "words":
                    foreach (Line line in story.lines)
                    {
                        Voice voice = Story.VoiceOf(line, part[1]);
                        Say(story.SpeakerName(line, part[1]) + "|" + Story.Text(line, part[1]) + "|" + (voice == null ? "-" : voice.file + (voice.outdated ? " outdated" : "")));
                        foreach (Choice choice in line.choices) Say("> " + Story.Text(choice, part[1]));
                    }
                    break;
                case "import":
                    Import();
                    break;
                case "example":
                    Example(part[1]);
                    break;
                default: throw new Exception("Unknown command " + part[0]);
            }
        }
        File.WriteAllText("output.txt", Out.ToString(), new UTF8Encoding(false));
        return 0;
    }

    static void Import()
    {
        var file = new UnityEngine.Object();
        AssetDatabase.Assets["Story/story.json"] = file;
        AssetDatabase.Assets["Story/vo/a.default.wav"] = new AudioClip { name = "hello" };
        Selection.activeObject = file;
        MethodInfo menu = typeof(StoryImporter).GetMethod("ImportSelected", BindingFlags.Static | BindingFlags.NonPublic);
        MethodInfo can = typeof(StoryImporter).GetMethod("CanImport", BindingFlags.Static | BindingFlags.NonPublic);
        Say("can " + can.Invoke(null, null));
        menu.Invoke(null, null);
        var first = (Story)Selection.activeObject;
        Say(AssetDatabase.GetAssetPath(first) + " " + first.lines[0].voices[0].clip.name);
        // Again after the recording is gone: the same asset, without the clip.
        AssetDatabase.Assets.Remove("Story/vo/a.default.wav");
        Selection.activeObject = file;
        menu.Invoke(null, null);
        Say(first == Selection.activeObject ? "same asset" : "another asset");
        Say(first.lines[0].voices[0].clip == null ? "no clip" : "old clip");
        File.WriteAllText("Story/story.json", "{\"format\":\"else\"}");
        Selection.activeObject = file;
        menu.Invoke(null, null);
        Say(first.format + " " + string.Join(" ", EditorUtility.Dialogs.ToArray()));
        foreach (string line in Debug.Log_) Say(line);
    }

    static void Example(string json)
    {
        var example = new StoryExample { story = Story.FromJson(json), locale = "el" };
        example.story.lines[0].voices[1].clip = new AudioClip { name = "hello" };
        Call(example, "Start");
        for (int turn = 0; turn < 6; turn++)
        {
            GUILayout.Shown.Clear();
            GUILayout.Pressed = null;
            Call(example, "OnGUI");
            Say(string.Join(" ", GUILayout.Shown.ToArray()));
            string button = GUILayout.Shown.FindLast(text => text.StartsWith("["));
            if (button == null) break;
            GUILayout.Pressed = button.Trim('[', ']');
            Call(example, "OnGUI");
        }
        Say("played " + string.Join(",", AudioSource.Played.ToArray()));
    }

    static void Call(object target, string method)
    {
        target.GetType().GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(target, null);
    }
}
