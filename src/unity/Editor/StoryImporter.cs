// SPDX-License-Identifier: AGPL-3.0-only
// Script Orchard for Unity (preview): makes story.asset from story.json.
using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace ScriptOrchard.Importing
{
    public static class StoryImporter
    {
        const string Menu = "Assets/Import Script Orchard story";

        [MenuItem(Menu, true)]
        static bool CanImport()
        {
            return AssetDatabase.GetAssetPath(Selection.activeObject).EndsWith(".json");
        }

        [MenuItem(Menu)]
        static void ImportSelected()
        {
            try
            {
                Selection.activeObject = Import(AssetDatabase.GetAssetPath(Selection.activeObject));
            }
            catch (Exception problem)
            {
                EditorUtility.DisplayDialog("Script Orchard", problem.Message, "OK");
            }
        }

        /// <summary>
        /// Makes the asset beside the file, or updates it: whatever uses the
        /// asset keeps it. Call it from your own build scripts too.
        /// </summary>
        public static Story Import(string path)
        {
            string json = File.ReadAllText(path);
            Story read = Story.FromJson(json);
            string place = Path.ChangeExtension(path, ".asset");
            Story story = AssetDatabase.LoadAssetAtPath<Story>(place);
            if (story == null)
            {
                story = read;
                AssetDatabase.CreateAsset(story, place);
            }
            else JsonUtility.FromJsonOverwrite(json, story);
            string folder = Path.GetDirectoryName(path).Replace('\\', '/');
            var missing = new List<string>();
            foreach (Line line in story.lines)
                foreach (Voice voice in line.voices)
                {
                    voice.clip = AssetDatabase.LoadAssetAtPath<AudioClip>(folder + "/" + voice.file);
                    if (voice.clip == null) missing.Add(voice.file);
                }
            EditorUtility.SetDirty(story);
            AssetDatabase.SaveAssets();
            if (missing.Count > 0)
                Debug.LogWarning("Script Orchard: these recordings are not beside the story: " + string.Join(", ", missing.ToArray()));
            Debug.Log("Script Orchard: " + place + " has " + story.lines.Length + " lines.");
            return story;
        }
    }
}
