// SPDX-License-Identifier: AGPL-3.0-only
// Script Orchard for Unity (preview): a conversation with plain buttons.
// Add it to an object in a scene, choose the story asset and press Play.
using UnityEngine;

namespace ScriptOrchard
{
    public class StoryExample : MonoBehaviour
    {
        public Story story;
        [Tooltip("The name of a start. Empty for the first one.")]
        public string start = "";
        [Tooltip("A language such as el or pt-BR. Empty for the original.")]
        public string locale = "";

        StoryRunner runner;

        void Start()
        {
            if (story == null) return;
            runner = new StoryRunner(story);
            runner.LineStarted += Speak;
            if (!runner.Begin(start)) Debug.LogWarning(runner.Error);
        }

        void Speak(Line line)
        {
            Voice voice = Story.VoiceOf(line, locale);
            if (voice != null && voice.clip != null)
                AudioSource.PlayClipAtPoint(voice.clip, transform.position);
        }

        void OnGUI()
        {
            if (runner == null || runner.Current == null) return;
            Line line = runner.Current;
            GUILayout.Label(story.SpeakerName(line, locale));
            GUILayout.Label(Story.Text(line, locale));
            if (runner.CanContinue)
            {
                if (GUILayout.Button("Next")) runner.Continue();
                return;
            }
            foreach (Choice choice in runner.Choices())
                if (GUILayout.Button(Story.Text(choice, locale)))
                {
                    runner.Choose(choice.id);
                    return;
                }
        }
    }
}
