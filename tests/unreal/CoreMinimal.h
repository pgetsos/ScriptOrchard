// Small stand-ins for the parts of Unreal that ScriptOrchardTables.h uses, so
// that a plain C++ compiler can check it. Unreal's own header tool is stricter.
#pragma once

#include <vector>

#define USTRUCT(...)
#define UPROPERTY(...)
#define GENERATED_BODY()

struct FString { const char* Text = ""; };
struct FName { int Index = 0; };
template <typename T> using TArray = std::vector<T>;
template <typename T> struct TSoftObjectPtr { const char* Path = ""; };
