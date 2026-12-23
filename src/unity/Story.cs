// SPDX-License-Identifier: AGPL-3.0-only
// Script Orchard for Unity (preview): a story as an asset.
// "Import Script Orchard story" in the Assets menu makes it from story.json.
using System;
using UnityEngine;

namespace ScriptOrchard
{
    [Serializable]
    public class Translation
    {
        public string locale = "";
        public string text = "";
    }

    /// <summary>op is one of = != > < >= <=</summary>
    [Serializable]
    public class Comparison
    {
        public string variable = "";
        public string op = "";
        public double value;
    }

    /// <summary>Holds when one of its comparisons does.</summary>
    [Serializable]
    public class Condition
    {
        public Comparison[] any = new Comparison[0];
    }

    /// <summary>op is "set" or "add".</summary>
    [Serializable]
    public class Effect
    {
        public string variable = "";
        public string op = "";
        public double value;
    }

    /// <summary>A recording. The locale "" is the language of the story.</summary>
    [Serializable]
    public class Voice
    {
        public string locale = "";
        /// <summary>The file beside story.json, such as "vo/line.el.wav".</summary>
        public string file = "";
        public double seconds;
        /// <summary>The words or the speaker have changed since it was recorded.</summary>
        public bool outdated;
        /// <summary>The importer fills this in.</summary>
        public AudioClip clip;
    }

    /// <summary>Something that happens during a line, in seconds from its start.</summary>
    [Serializable]
    public class Cue
    {
        public double at;
        public string kind = "";
        public string value = "";
    }

    [Serializable]
    public class Choice
    {
        public string id = "";
        public string text = "";
        /// <summary>The ID of the next line, or "" at the end of the conversation.</summary>
        public string target = "";
        /// <summary>The story goes on by itself. Players don't see this choice.</summary>
        public bool auto;
        public string consequence = "";
        /// <summary>The ID of the quest that this choice completes, or "".</summary>
        public string quest = "";
        public Condition[] conditions = new Condition[0];
        public Effect[] effects = new Effect[0];
        public Translation[] translations = new Translation[0];
    }

    [Serializable]
    public class Line
    {
        public string id = "";
        /// <summary>The name of a conversation that starts here, or "".</summary>
        public string start = "";
        /// <summary>The world event that this line answers, or "".</summary>
        public string trigger = "";
        public string speaker = "";
        public string text = "";
        public string character = "";
        public string scene = "";
        public string kind = "";
        public string emotion = "";
        public string direction = "";
        public string animation = "";
        public string cue = "";
        public Cue[] sequence = new Cue[0];
        public Condition[] requirements = new Condition[0];
        public Choice[] choices = new Choice[0];
        public Translation[] translations = new Translation[0];
        public Voice[] voices = new Voice[0];
    }

    [Serializable]
    public class Variable
    {
        public string id = "";
        /// <summary>The name for code, or "".</summary>
        public string key = "";
        public string title = "";
        public string kind = "";
        public string character = "";
        public double initial;
    }

    [Serializable]
    public class QuestStep
    {
        public string id = "";
        public string title = "";
        public bool optional;
        public Condition[] conditions = new Condition[0];
    }

    [Serializable]
    public class Quest
    {
        public string id = "";
        /// <summary>The name for code, or "".</summary>
        public string key = "";
        public string title = "";
        public string objectives = "";
        public string requirements = "";
        public string rewards = "";
        /// <summary>IDs of the quests that must be completed before.</summary>
        public string[] dependencies = new string[0];
        public QuestStep[] steps = new QuestStep[0];
        public Condition[] conditions = new Condition[0];
        /// <summary>The quest fails for good once all of these hold.</summary>
        public Condition[] failure = new Condition[0];
        public Effect[] effects = new Effect[0];
    }

    /// <summary>Where somebody is, from one hour of the day until another.</summary>
    [Serializable]
    public class Slot
    {
        public string id = "";
        public string npc = "";
        public string place = "";
        public double from;
        public double until;
        /// <summary>The ID of the line that they answer with.</summary>
        public string line = "";
    }

    [Serializable]
    public class Speaker
    {
        public string text = "";
        public Translation[] translations = new Translation[0];
    }

    public class Story : ScriptableObject
    {
        public const string Format = "script-orchard-unity";
        public const int Version = 1;

        public string format = "";
        public int version;
        public string title = "";
        /// <summary>Changes with every change of the story.</summary>
        public string revision = "";
        public Variable[] variables = new Variable[0];
        public Quest[] quests = new Quest[0];
        public Line[] lines = new Line[0];
        public Slot[] schedule = new Slot[0];
        public Speaker[] speakers = new Speaker[0];

        /// <summary>Reads story.json, also while the game runs. The voices have no clips then.</summary>
        public static Story FromJson(string json)
        {
            var story = CreateInstance<Story>();
            JsonUtility.FromJsonOverwrite(json, story);
            if (story.format != Format)
                throw new FormatException("This is not a story that Script Orchard saved for Unity.");
            if (story.version != Version)
                throw new FormatException("This story needs a newer importer. Copy all files of the download into your project.");
            return story;
        }

        /// <summary>
        /// The translation for a locale such as "pt-BR" or "pt_BR", or for its
        /// main language. Null means that the original text is shown.
        /// </summary>
        public static Translation Find(Translation[] translations, string locale)
        {
            if (string.IsNullOrEmpty(locale)) return null;
            string tag = Tag(locale);
            foreach (string wanted in new[] { tag, tag.Split('-')[0] })
                foreach (Translation item in translations)
                    if (Tag(item.locale) == wanted && item.text.Trim() != "") return item;
            return null;
        }

        static string Tag(string locale)
        {
            return locale.Replace('_', '-').ToLowerInvariant();
        }

        public static string Text(Line line, string locale = "")
        {
            Translation found = Find(line.translations, locale);
            return found == null ? line.text : found.text;
        }

        public static string Text(Choice choice, string locale = "")
        {
            Translation found = Find(choice.translations, locale);
            return found == null ? choice.text : found.text;
        }

        /// <summary>The name to show. Use line.speaker to pick a portrait: it is the same in every language.</summary>
        public string SpeakerName(Line line, string locale = "")
        {
            foreach (Speaker speaker in speakers)
                if (speaker.text == line.speaker)
                {
                    Translation found = Find(speaker.translations, locale);
                    return found == null ? line.speaker : found.text;
                }
            return line.speaker;
        }

        /// <summary>The recording in the language that Text shows, or null.</summary>
        public static Voice VoiceOf(Line line, string locale = "")
        {
            Translation found = Find(line.translations, locale);
            string shown = found == null ? "" : found.locale;
            return Array.Find(line.voices, voice => voice.locale == shown);
        }
    }
}
