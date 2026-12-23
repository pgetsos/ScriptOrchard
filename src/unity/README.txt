Script Orchard for Unity (preview)

This export is new. Its scripts were checked outside Unity, but not inside it
yet, so try it in a copy of your project first. It is written for Unity 2021
or newer.

First time
1. Copy the ScriptOrchard folder into the Assets folder of your project.
2. In the Project window, select Assets/ScriptOrchard/Story/story.json.
3. Right-click it and choose Import Script Orchard story. This makes
   story.asset beside it, with the recordings from the vo folder.
4. To look at it, add the StoryExample component to an object in a scene,
   choose story.asset as its story and press Play.

After changes in Script Orchard
Copy the new files over the old ones and import story.json again. The asset
stays the same, so everything that uses it keeps working. A recording keeps its
file name as long as its line exists.

In your own code
    var runner = new StoryRunner(story);
    runner.LineStarted += line => ShowLine(line);
    runner.QuestCompleted += quest => Celebrate(quest);
    runner.Begin("harbour");              // the name of a start
    runner.Trigger("enter_harbour");      // or a world event
    if (runner.CanContinue) runner.Continue();
    foreach (var choice in runner.Choices()) AddButton(choice);
    runner.Choose(choice.id);
    runner.SetVariable("coins", 5);       // by key or ID
    runner.GetQuest("find_lamp");         // Open, Completed or Failed
    string saved = runner.Save();
    runner.Load(saved);

Story.Text(line, "el"), story.SpeakerName(line, "el") and
Story.VoiceOf(line, "el") give the words, the name and the recording in a
language. Emotions, directions, animations and cues are fields of each line.
Unity reads signs such as <b> in a text as formatting. Turn Rich Text off where
you show dialogue if your story uses such signs as words.

License
The scripts use the GNU AGPL, version 3 (LICENSE.txt). Your story and your
recordings are yours.
