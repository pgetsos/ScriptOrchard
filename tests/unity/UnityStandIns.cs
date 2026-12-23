// Small stand-ins for the parts of Unity that src/unity uses, so that its
// scripts compile and run without Unity. JsonUtility is as strict as the real
// one: public fields of plain types, no maps, and no lists of mixed things.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text;

namespace UnityEngine
{
    public class Object
    {
        public string name = "";
    }

    public class ScriptableObject : Object
    {
        public static T CreateInstance<T>() where T : ScriptableObject
        {
            return (T)Activator.CreateInstance(typeof(T));
        }
    }

    public struct Vector3 { }

    public class Transform
    {
        public Vector3 position { get; set; }
    }

    public class MonoBehaviour : Object
    {
        public Transform transform = new Transform();
    }

    public class AudioClip : Object { }

    public class AudioSource
    {
        public static List<string> Played = new List<string>();
        public static void PlayClipAtPoint(AudioClip clip, Vector3 position)
        {
            Played.Add(clip.name);
        }
    }

    [AttributeUsage(AttributeTargets.Field)]
    public class TooltipAttribute : Attribute
    {
        public TooltipAttribute(string text) { }
    }

    public static class Debug
    {
        public static List<string> Log_ = new List<string>();
        public static void Log(object message) { Log_.Add("log " + message); }
        public static void LogWarning(object message) { Log_.Add("warning " + message); }
    }

    public class GUILayoutOption { }

    public static class GUILayout
    {
        public static List<string> Shown = new List<string>();
        public static string Pressed;
        public static void Label(string text, params GUILayoutOption[] options)
        {
            Shown.Add(text);
        }
        public static bool Button(string text, params GUILayoutOption[] options)
        {
            Shown.Add("[" + text + "]");
            return text == Pressed;
        }
    }

    public static class JsonUtility
    {
        public static T FromJson<T>(string json)
        {
            object result = Activator.CreateInstance(typeof(T), true);
            Fill(result, Read(json));
            return (T)result;
        }

        public static void FromJsonOverwrite(string json, object target)
        {
            Fill(target, Read(json));
        }

        public static string ToJson(object value)
        {
            var text = new StringBuilder();
            Write(text, value, value.GetType());
            return text.ToString();
        }

        static Dictionary<string, object> Read(string json)
        {
            int at = 0;
            object value;
            try { value = Value(json, ref at, 0); }
            catch (IndexOutOfRangeException) { throw new ArgumentException("JSON parse error at the end"); }
            Space(json, ref at);
            if (at != json.Length || !(value is Dictionary<string, object>))
                throw new ArgumentException("JSON parse error");
            return (Dictionary<string, object>)value;
        }

        static void Space(string s, ref int at)
        {
            while (at < s.Length && " \t\r\n".IndexOf(s[at]) >= 0) at++;
        }

        static void Expect(string s, ref int at, char sign)
        {
            Space(s, ref at);
            if (at >= s.Length || s[at] != sign) throw new ArgumentException("JSON parse error at " + at);
            at++;
        }

        static object Value(string s, ref int at, int depth)
        {
            Space(s, ref at);
            // Unity stops at ten levels of nested classes.
            if (at >= s.Length || depth > 20) throw new ArgumentException("JSON parse error");
            char c = s[at];
            if (c == '{')
            {
                var map = new Dictionary<string, object>();
                at++;
                Space(s, ref at);
                if (s[at] == '}') { at++; return map; }
                for (;;)
                {
                    Space(s, ref at);
                    string key = Text(s, ref at);
                    Expect(s, ref at, ':');
                    map.Add(key, Value(s, ref at, depth + 1));
                    Space(s, ref at);
                    if (s[at] == ',') { at++; continue; }
                    Expect(s, ref at, '}');
                    return map;
                }
            }
            if (c == '[')
            {
                var list = new List<object>();
                at++;
                Space(s, ref at);
                if (s[at] == ']') { at++; return list; }
                for (;;)
                {
                    list.Add(Value(s, ref at, depth + 1));
                    Space(s, ref at);
                    if (s[at] == ',') { at++; continue; }
                    Expect(s, ref at, ']');
                    return list;
                }
            }
            if (c == '"') return Text(s, ref at);
            int from = at;
            while (at < s.Length && ",]} \t\r\n".IndexOf(s[at]) < 0) at++;
            string word = s.Substring(from, at - from);
            if (word == "true") return true;
            if (word == "false") return false;
            double number;
            if (!double.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out number))
                throw new ArgumentException("JSON parse error at " + from);
            return number;
        }

        static string Text(string s, ref int at)
        {
            Expect(s, ref at, '"');
            var text = new StringBuilder();
            for (;;)
            {
                char c = s[at++];
                if (c == '"') return text.ToString();
                if (c < ' ') throw new ArgumentException("JSON parse error: control sign");
                if (c != '\\') { text.Append(c); continue; }
                c = s[at++];
                int place = "\"\\/bfnrt".IndexOf(c);
                if (place >= 0) text.Append("\"\\/\b\f\n\r\t"[place]);
                else if (c == 'u')
                {
                    text.Append((char)Convert.ToInt32(s.Substring(at, 4), 16));
                    at += 4;
                }
                else throw new ArgumentException("JSON parse error: escape");
            }
        }

        static bool Plain(Type type)
        {
            return type.IsDefined(typeof(SerializableAttribute), false);
        }

        static void Fill(object target, Dictionary<string, object> from)
        {
            foreach (KeyValuePair<string, object> item in from)
            {
                FieldInfo field = target.GetType().GetField(item.Key, BindingFlags.Instance | BindingFlags.Public);
                // Unity passes over such a field in silence. Here it is a mistake.
                if (field == null) throw new InvalidOperationException(target.GetType().Name + " has no field " + item.Key);
                field.SetValue(target, Convert_(item.Value, field.FieldType));
            }
        }

        static object Convert_(object value, Type type)
        {
            if (type == typeof(string)) return (string)value;
            if (type == typeof(bool)) return (bool)value;
            if (type == typeof(double)) return (double)value;
            if (type == typeof(int)) return checked((int)(double)value);
            if (type.IsArray)
            {
                var list = (List<object>)value;
                Array array = Array.CreateInstance(type.GetElementType(), list.Count);
                for (int i = 0; i < list.Count; i++) array.SetValue(Convert_(list[i], type.GetElementType()), i);
                return array;
            }
            if (!Plain(type)) throw new InvalidOperationException(type.Name + " is not serializable");
            object made = Activator.CreateInstance(type, true);
            Fill(made, (Dictionary<string, object>)value);
            return made;
        }

        static void Write(StringBuilder to, object value, Type type)
        {
            if (type == typeof(string)) { Quote(to, (string)value ?? ""); return; }
            if (type == typeof(bool)) { to.Append((bool)value ? "true" : "false"); return; }
            if (type == typeof(double) || type == typeof(int))
            {
                to.Append(((IFormattable)value).ToString(type == typeof(double) ? "R" : "D", CultureInfo.InvariantCulture));
                return;
            }
            if (type.IsArray)
            {
                to.Append('[');
                int n = 0;
                foreach (object item in (IEnumerable)value)
                {
                    if (n++ > 0) to.Append(',');
                    Write(to, item, type.GetElementType());
                }
                to.Append(']');
                return;
            }
            if (!Plain(type)) throw new InvalidOperationException(type.Name + " is not serializable");
            to.Append('{');
            int fields = 0;
            foreach (FieldInfo field in type.GetFields(BindingFlags.Instance | BindingFlags.Public))
            {
                if (fields++ > 0) to.Append(',');
                Quote(to, field.Name);
                to.Append(':');
                Write(to, field.GetValue(value), field.FieldType);
            }
            to.Append('}');
        }

        static void Quote(StringBuilder to, string text)
        {
            to.Append('"');
            foreach (char c in text)
                if (c == '"' || c == '\\') to.Append('\\').Append(c);
                else if (c < ' ') to.Append("\\u").Append(((int)c).ToString("x4"));
                else to.Append(c);
            to.Append('"');
        }
    }
}

namespace UnityEditor
{
    using UnityEngine;

    [AttributeUsage(AttributeTargets.Method)]
    public class MenuItemAttribute : Attribute
    {
        public MenuItemAttribute(string name, bool validate = false) { }
    }

    public static class Selection
    {
        public static UnityEngine.Object activeObject;
    }

    public static class EditorUtility
    {
        public static List<string> Dialogs = new List<string>();
        public static void SetDirty(UnityEngine.Object target) { AssetDatabase.Dirty = target; }
        public static bool DisplayDialog(string title, string message, string ok)
        {
            Dialogs.Add(message);
            return true;
        }
    }

    public static class AssetDatabase
    {
        public static Dictionary<string, UnityEngine.Object> Assets = new Dictionary<string, UnityEngine.Object>();
        public static UnityEngine.Object Dirty;
        public static int Saved;
        public static T LoadAssetAtPath<T>(string path) where T : UnityEngine.Object
        {
            UnityEngine.Object found;
            return Assets.TryGetValue(path, out found) ? found as T : null;
        }
        public static void CreateAsset(UnityEngine.Object asset, string path) { Assets.Add(path, asset); }
        public static string GetAssetPath(UnityEngine.Object asset)
        {
            foreach (KeyValuePair<string, UnityEngine.Object> item in Assets)
                if (item.Value == asset) return item.Key;
            return "";
        }
        public static void SaveAssets() { Saved++; }
    }
}
