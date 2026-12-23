// SPDX-License-Identifier: AGPL-3.0-only
// Script Orchard for Unity (preview): plays a story, with its rules, effects
// and quests. It draws nothing. StoryExample.cs shows how to use it.
using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace ScriptOrchard
{
    public enum QuestState { Unknown, Open, Completed, Failed }

    public class StoryRunner
    {
        /// <summary>A line is shown now.</summary>
        public event Action<Line> LineStarted;
        /// <summary>The player took a choice of a line, or the story went on by itself.</summary>
        public event Action<Choice, Line> ChoiceMade;
        /// <summary>The variable, its old value and its new one.</summary>
        public event Action<Variable, double, double> VariableChanged;
        public event Action<Quest> QuestCompleted;
        public event Action<Quest> QuestFailed;
        /// <summary>The conversation ended after this line.</summary>
        public event Action<Line> ConversationEnded;

        public readonly Story Story;
        /// <summary>The line that is shown, or null outside a conversation.</summary>
        public Line Current { get; private set; }
        /// <summary>Why the last call returned false.</summary>
        public string Error { get; private set; }

        readonly Dictionary<string, Line> lines = new Dictionary<string, Line>();
        readonly Dictionary<string, Line> starts = new Dictionary<string, Line>();
        readonly Dictionary<string, Quest> quests = new Dictionary<string, Quest>();
        readonly Dictionary<string, Variable> variables = new Dictionary<string, Variable>();
        readonly HashSet<string> completed = new HashSet<string>();
        readonly HashSet<string> failed = new HashSet<string>();
        Dictionary<string, double> values = new Dictionary<string, double>();

        public StoryRunner(Story story)
        {
            Story = story;
            Error = "";
            foreach (Line line in story.lines)
            {
                lines[line.id] = line;
                if (line.start != "" && !starts.ContainsKey(line.start)) starts[line.start] = line;
            }
            foreach (Quest quest in story.quests) quests[quest.id] = quest;
            foreach (Variable variable in story.variables) variables[variable.id] = variable;
            Reset();
        }

        /// <summary>Forgets everything that has happened: variables, quests and the current line.</summary>
        public void Reset()
        {
            Current = null;
            values = new Dictionary<string, double>();
            foreach (Variable variable in Story.variables) values[variable.id] = variable.initial;
            completed.Clear();
            failed.Clear();
            Fail();
        }

        // Conversations

        /// <summary>
        /// Starts a conversation by the name of its start or the ID of a line.
        /// Without a name, the first start of the story. Values stay as they are.
        /// </summary>
        public bool Begin(string start = "")
        {
            Line line;
            if (string.IsNullOrEmpty(start)) line = First();
            else if (!starts.TryGetValue(start, out line)) lines.TryGetValue(start, out line);
            if (line == null) return No("The story has no start " + start + ".");
            if (!Meets(line.requirements, values)) return No("The requirements of this start are not met.");
            Show(line);
            return true;
        }

        /// <summary>Starts the first line that answers this world event and whose requirements are met.</summary>
        public bool Trigger(string worldEvent)
        {
            foreach (Line line in Story.lines)
                if (worldEvent != "" && line.trigger == worldEvent && Meets(line.requirements, values))
                {
                    Show(line);
                    return true;
                }
            return No("No line answers " + worldEvent + " now.");
        }

        /// <summary>The choices that the player has now. Empty when CanContinue is true.</summary>
        public List<Choice> Choices()
        {
            var open = new List<Choice>();
            if (Current == null || Next() != null) return open;
            foreach (Choice choice in Current.choices)
                if (IsOpen(choice)) open.Add(choice);
            return open;
        }

        /// <summary>The line needs no choice: show a button for more, and call Continue.</summary>
        public bool CanContinue
        {
            get
            {
                if (Current == null) return false;
                return Current.choices.Length == 0 || (Next() != null && IsOpen(Next()));
            }
        }

        /// <summary>Goes on without a choice: to the next line, or out of the conversation after its last one.</summary>
        public bool Continue()
        {
            if (!CanContinue) return No(Current == null ? "No conversation is running." : "This line needs a choice.");
            if (Current.choices.Length > 0) return Take(Next());
            Stop();
            return true;
        }

        /// <summary>Takes a choice by its ID.</summary>
        public bool Choose(string id)
        {
            if (Current == null) return No("No conversation is running.");
            Choice choice = Array.Find(Current.choices, item => item.id == id);
            if (choice == null) return No("This line has no choice " + id + ".");
            return Take(choice);
        }

        /// <summary>Leaves the conversation.</summary>
        public void Stop()
        {
            Error = "";
            Line last = Current;
            Current = null;
            if (last != null && ConversationEnded != null) ConversationEnded(last);
        }

        /// <summary>Who is at a place at this hour of the day.</summary>
        public List<Slot> Present(string place, double hour)
        {
            var found = new List<Slot>();
            foreach (Slot slot in Story.schedule)
            {
                bool now = slot.from < slot.until
                    ? hour >= slot.from && hour < slot.until
                    : hour >= slot.from || hour < slot.until;
                if (now && slot.place == place) found.Add(slot);
            }
            return found;
        }

        // Variables and quests, by key or ID

        public double GetVariable(string key)
        {
            Variable variable = FindVariable(key);
            if (variable != null) return values[variable.id];
            Debug.LogWarning("Script Orchard: unknown variable " + key);
            return 0;
        }

        /// <summary>Changes a variable. Quests can fail because of it.</summary>
        public bool SetVariable(string key, double value)
        {
            Variable variable = FindVariable(key);
            if (variable == null) return No("Unknown variable " + key + ".");
            Error = "";
            Dictionary<string, double> before = values;
            values = new Dictionary<string, double>(values);
            values[variable.id] = value;
            List<Quest> lost = Fail();
            Announce(before, null, lost);
            return true;
        }

        public bool AddToVariable(string key, double amount)
        {
            Variable variable = FindVariable(key);
            if (variable == null) return No("Unknown variable " + key + ".");
            return SetVariable(variable.id, Sum(values[variable.id], amount));
        }

        public QuestState GetQuest(string key)
        {
            Quest quest = FindQuest(key);
            if (quest == null) return QuestState.Unknown;
            if (completed.Contains(quest.id)) return QuestState.Completed;
            return failed.Contains(quest.id) ? QuestState.Failed : QuestState.Open;
        }

        Variable FindVariable(string key)
        {
            Variable found;
            if (string.IsNullOrEmpty(key)) return null;
            return variables.TryGetValue(key, out found) ? found : Array.Find(Story.variables, item => item.key == key);
        }

        Quest FindQuest(string key)
        {
            Quest found;
            if (string.IsNullOrEmpty(key)) return null;
            return quests.TryGetValue(key, out found) ? found : Array.Find(Story.quests, item => item.key == key);
        }

        // Saved games

        [Serializable]
        class SavedValue
        {
            public string id = "";
            public double value;
        }

        [Serializable]
        class SavedGame
        {
            public int format;
            public string revision = "";
            public string at = "";
            public SavedValue[] values = new SavedValue[0];
            public string[] completed = new string[0];
            public string[] failed = new string[0];
        }

        const int SaveFormat = 1;

        /// <summary>The state as text, for a saved game.</summary>
        public string Save()
        {
            var saved = new SavedGame { format = SaveFormat, revision = Story.revision, at = Current == null ? "" : Current.id };
            var list = new List<SavedValue>();
            foreach (KeyValuePair<string, double> item in values)
                list.Add(new SavedValue { id = item.Key, value = item.Value });
            saved.values = list.ToArray();
            saved.completed = new List<string>(completed).ToArray();
            saved.failed = new List<string>(failed).ToArray();
            return JsonUtility.ToJson(saved);
        }

        /// <summary>
        /// Reads what Save wrote, also with an older version of the story. New
        /// variables have their first value, and what the story no longer has is
        /// left out. When the line is gone, no conversation is running.
        /// </summary>
        public bool Load(string text)
        {
            SavedGame saved = null;
            try
            {
                saved = JsonUtility.FromJson<SavedGame>(text);
            }
            catch (ArgumentException)
            {
            }
            if (saved == null || saved.format < 1) return No("This is not a saved game.");
            if (saved.format > SaveFormat) return No("This saved game needs a newer version of StoryRunner.");
            Reset();
            Error = "";
            failed.Clear();
            foreach (SavedValue item in saved.values)
                if (values.ContainsKey(item.id)) values[item.id] = item.value;
            foreach (string id in saved.completed)
                if (quests.ContainsKey(id)) completed.Add(id);
            foreach (string id in saved.failed)
                if (quests.ContainsKey(id) && !completed.Contains(id)) failed.Add(id);
            Fail();
            Line line;
            if (lines.TryGetValue(saved.at, out line)) Current = line;
            return true;
        }

        // Rules

        /// <summary>Whether the player can take this choice of the current line now.</summary>
        public bool IsOpen(Choice choice)
        {
            return Current != null && After(choice) != null;
        }

        /// <summary>The values after a choice, or null when it is closed.</summary>
        Dictionary<string, double> After(Choice choice)
        {
            if (!Meets(Current.requirements, values) || !Meets(choice.conditions, values)) return null;
            Line target = null;
            if (choice.target != "" && !lines.TryGetValue(choice.target, out target)) return null;
            Quest quest = null;
            if (choice.quest != "" && (!quests.TryGetValue(choice.quest, out quest) || !CanComplete(quest))) return null;
            var next = new Dictionary<string, double>(values);
            if (!Apply(choice.effects, next)) return null;
            if (quest != null && !Apply(quest.effects, next)) return null;
            return target == null || Meets(target.requirements, next) ? next : null;
        }

        bool CanComplete(Quest quest)
        {
            if (completed.Contains(quest.id) || failed.Contains(quest.id) || HasFailed(quest)) return false;
            foreach (string id in quest.dependencies)
                if (!completed.Contains(id)) return false;
            foreach (QuestStep step in quest.steps)
                if (!step.optional && !Meets(step.conditions, values)) return false;
            return Meets(quest.conditions, values);
        }

        bool HasFailed(Quest quest)
        {
            return quest.failure.Length > 0 && Meets(quest.failure, values);
        }

        static bool Apply(Effect[] effects, Dictionary<string, double> to)
        {
            foreach (Effect effect in effects)
            {
                if (!to.ContainsKey(effect.variable)) return false;
                to[effect.variable] = effect.op == "add" ? Sum(to[effect.variable], effect.value) : effect.value;
            }
            return true;
        }

        /// <summary>0.1 + 0.2 is 0.3 here, as in Script Orchard.</summary>
        static double Sum(double a, double b)
        {
            double sum = a + b;
            CultureInfo plain = CultureInfo.InvariantCulture;
            // Larger numbers can't be read back.
            return Math.Abs(sum) < 1e300 ? double.Parse(sum.ToString("E14", plain), NumberStyles.Float, plain) : sum;
        }

        static bool Meets(Condition[] conditions, Dictionary<string, double> now)
        {
            foreach (Condition condition in conditions)
                if (!Array.Exists(condition.any, item => Holds(item, now))) return false;
            return true;
        }

        static bool Holds(Comparison item, Dictionary<string, double> now)
        {
            double a, b = item.value;
            if (!now.TryGetValue(item.variable, out a)) return false;
            // Numbers that differ only by rounding are equal.
            bool same = a == b || Math.Abs(a - b) < Math.Max(1e-9, 1e-12 * Math.Max(Math.Abs(a), Math.Abs(b)));
            switch (item.op)
            {
                case "=": return same;
                case "!=": return !same;
                case ">": return a > b && !same;
                case "<": return a < b && !same;
                case ">=": return a > b || same;
                case "<=": return a < b || same;
                default: return false;
            }
        }

        // Changes

        Line First()
        {
            foreach (Line line in Story.lines)
                if (line.start != "") return line;
            return Story.lines.Length > 0 ? Story.lines[0] : null;
        }

        /// <summary>The choice that the story takes by itself, or null.</summary>
        Choice Next()
        {
            return Current.choices.Length == 1 && Current.choices[0].auto ? Current.choices[0] : null;
        }

        bool Take(Choice choice)
        {
            Dictionary<string, double> next = After(choice);
            if (next == null) return No("This choice is closed now.");
            Error = "";
            Dictionary<string, double> before = values;
            Line from = Current;
            Quest quest = choice.quest == "" ? null : quests[choice.quest];
            values = next;
            if (quest != null) completed.Add(quest.id);
            List<Quest> lost = Fail();
            Current = choice.target == "" ? null : lines[choice.target];
            Line to = Current;
            if (ChoiceMade != null) ChoiceMade(choice, from);
            Announce(before, quest, lost);
            // Something that listens may have started another conversation.
            if (Current != to) return true;
            if (to != null) Show(to);
            else if (ConversationEnded != null) ConversationEnded(from);
            return true;
        }

        void Show(Line line)
        {
            Error = "";
            Current = line;
            if (LineStarted != null) LineStarted(line);
        }

        /// <summary>Quests fail for good. Returns those that failed just now.</summary>
        List<Quest> Fail()
        {
            var lost = new List<Quest>();
            foreach (Quest quest in Story.quests)
                if (!completed.Contains(quest.id) && !failed.Contains(quest.id) && HasFailed(quest)) lost.Add(quest);
            foreach (Quest quest in lost) failed.Add(quest.id);
            return lost;
        }

        void Announce(Dictionary<string, double> before, Quest done, List<Quest> lost)
        {
            Dictionary<string, double> after = values;
            if (VariableChanged != null)
                foreach (Variable variable in Story.variables)
                    if (before[variable.id] != after[variable.id])
                        VariableChanged(variable, before[variable.id], after[variable.id]);
            if (done != null && QuestCompleted != null) QuestCompleted(done);
            if (QuestFailed != null)
                foreach (Quest quest in lost) QuestFailed(quest);
        }

        bool No(string reason)
        {
            Error = reason;
            return false;
        }
    }
}
