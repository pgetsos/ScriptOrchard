Script Orchard for Unreal Engine 5 (preview)

This export is new. Its files were checked outside Unreal, but not inside it
yet, so try them in a copy of your project first. Unreal gets the data of your
story. The rules are in the tables, and your game applies them.

First time
1. Copy Source/ScriptOrchardTables.h into the source folder of your game
   module, beside its Build.cs file, and build the project. A project without
   C++ needs its first C++ class for this: Tools > New C++ Class.
2. Drag the files in Voice into Content/ScriptOrchard/Voice in the Content
   Browser. The tables look for the recordings there.
3. Drag the files in Tables into Content/ScriptOrchard. Unreal asks for the row
   type of each one:
     DT_ScriptOrchardLines          ScriptOrchardLine
     DT_ScriptOrchardTranslations   ScriptOrchardTranslation
     DT_ScriptOrchardVariables      ScriptOrchardVariable
     DT_ScriptOrchardQuests         ScriptOrchardQuest
     DT_ScriptOrchardSchedule       ScriptOrchardSlot
   A table without rows is not in the download.

After changes in Script Orchard
Replace the files, then right-click each table and choose Reimport. Rows and
recordings keep their names as long as their lines exist.

How a conversation runs
- It starts at the row of ScriptOrchardLine whose Start is the name you want,
  or whose Trigger is a world event, when its Requirements hold.
- A list of conditions holds when all of them do. A condition holds when one
  comparison in Any does. Treat numbers that differ by less than 0.000000001
  as equal. A comparison with a variable that doesn't exist doesn't hold.
- A line without choices ends the conversation.
- A line whose only choice has Auto goes on by itself.
- A choice is open when all of these are true:
    the Requirements of its line and its own Conditions hold,
    Target is None or an existing row,
    Quest is None, or an existing quest that is neither completed nor failed,
      whose Failure is empty or doesn't hold, whose Dependencies are completed,
      whose Steps without Optional hold, and whose Conditions hold,
    the variables of all effects exist,
    the Requirements of the Target hold after the effects.
- Taking a choice applies its Effects, then the Effects of its Quest, which is
  completed now. Then every other open quest whose Failure isn't empty and
  holds has failed for good. Then the Target is shown.

Languages
For the Greek words of a line or choice, find the row "el." followed by its
name in DT_ScriptOrchardTranslations. For "pt-BR", try "pt-BR." and then "pt.".
Without a row, show the original.

License
ScriptOrchardTables.h uses the GNU AGPL, version 3 (LICENSE.txt). Your story
and your recordings are yours.
