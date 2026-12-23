#include "../../src/unreal/ScriptOrchardTables.h"

int main()
{
	FScriptOrchardLine Line;
	FScriptOrchardTranslation Translation;
	FScriptOrchardVariable Variable;
	FScriptOrchardQuest Quest;
	FScriptOrchardSlot Slot;
	Line.Choices.push_back({});
	Line.Sequence.push_back({});
	Quest.Steps.push_back({});
	const FTableRowBase* Rows[] = {&Line, &Translation, &Variable, &Quest, &Slot};
	return sizeof(Rows) / sizeof(Rows[0]) == 5 && Variable.Initial == 0.0 && !Line.Choices[0].Auto ? 0 : 1;
}
