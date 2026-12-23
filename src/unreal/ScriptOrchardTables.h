// SPDX-License-Identifier: AGPL-3.0-only
// Script Orchard for Unreal Engine 5 (preview): a struct for each data table.
// README.txt says where this file goes and how the rules work.
#pragma once

#include "CoreMinimal.h"
#include "Engine/DataTable.h"
#include "Sound/SoundBase.h"
#include "ScriptOrchardTables.generated.h"

/** Compares a variable with a value. Op is one of = != > < >= <= */
USTRUCT(BlueprintType)
struct FScriptOrchardComparison
{
	GENERATED_BODY()

	/** Row name in DT_ScriptOrchardVariables. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Variable;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Op;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double Value = 0.0;
};

/** Holds when one of its comparisons does. */
USTRUCT(BlueprintType)
struct FScriptOrchardCondition
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardComparison> Any;
};

/** Changes a variable. Op is "set" or "add". */
USTRUCT(BlueprintType)
struct FScriptOrchardEffect
{
	GENERATED_BODY()

	/** Row name in DT_ScriptOrchardVariables. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Variable;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Op;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double Value = 0.0;
};

USTRUCT(BlueprintType)
struct FScriptOrchardChoice
{
	GENERATED_BODY()

	/** Finds the translation: "el." and this name in DT_ScriptOrchardTranslations. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Id;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Text;

	/** Row name of the next line. None ends the conversation. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Target;

	/** The story goes on by itself. Players don't see this choice. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	bool Auto = false;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Consequence;

	/** Row name of the quest that this choice completes, or None. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Quest;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCondition> Conditions;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardEffect> Effects;
};

/** Something that happens during a line, in seconds from its start. */
USTRUCT(BlueprintType)
struct FScriptOrchardCue
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double At = 0.0;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Kind;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Value;
};

/** For DT_ScriptOrchardLines. */
USTRUCT(BlueprintType)
struct FScriptOrchardLine : public FTableRowBase
{
	GENERATED_BODY()

	/** The name of a conversation that starts here, or empty. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Start;

	/** The world event that this line answers, or empty. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Trigger;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Speaker;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard", meta = (MultiLine = true))
	FString Text;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TSoftObjectPtr<USoundBase> Voice;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double VoiceSeconds = 0.0;

	/** The words or the speaker have changed since it was recorded. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	bool VoiceOutdated = false;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCondition> Requirements;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardChoice> Choices;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Kind;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Character;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Scene;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Emotion;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Direction;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Animation;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Cue;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCue> Sequence;
};

/** For DT_ScriptOrchardTranslations. Its rows are named "el.line" or "pt-BR.choice". */
USTRUCT(BlueprintType)
struct FScriptOrchardTranslation : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Locale;

	/** Row name of the line, or Id of the choice. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Of;

	/** Empty for a choice. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Speaker;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard", meta = (MultiLine = true))
	FString Text;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TSoftObjectPtr<USoundBase> Voice;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double VoiceSeconds = 0.0;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	bool VoiceOutdated = false;
};

/** For DT_ScriptOrchardVariables. */
USTRUCT(BlueprintType)
struct FScriptOrchardVariable : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Title;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Kind;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Character;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double Initial = 0.0;
};

USTRUCT(BlueprintType)
struct FScriptOrchardStep
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Title;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	bool Optional = false;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCondition> Conditions;
};

/** For DT_ScriptOrchardQuests. */
USTRUCT(BlueprintType)
struct FScriptOrchardQuest : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Title;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Objectives;

	/** What the writer says about it. Conditions has the rules. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Requirements;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Rewards;

	/** Row names of the quests that must be completed before. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FName> Dependencies;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardStep> Steps;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCondition> Conditions;

	/** The quest fails for good once all of these hold. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardCondition> Failure;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	TArray<FScriptOrchardEffect> Effects;
};

/** For DT_ScriptOrchardSchedule: where somebody is, from one hour until another. */
USTRUCT(BlueprintType)
struct FScriptOrchardSlot : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Npc;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FString Place;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double From = 0.0;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	double Until = 0.0;

	/** Row name of the line that they answer with, or None. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard")
	FName Line;
};
