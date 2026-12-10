#pragma once

#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string_view>

inline void WriteSupramarkSmokeResult(
    winrt::Microsoft::ReactNative::LogLevel,
    winrt::hstring const &message) {
  if (!std::wstring_view{message}.starts_with(L"SUPRAMARK_WINDOWS_SMOKE_")) {
    return;
  }

  wchar_t path[32768]{};
  const auto length = GetEnvironmentVariableW(
      L"SUPRAMARK_WINDOWS_SMOKE_RESULT", path, ARRAYSIZE(path));
  if (length == 0 || length >= ARRAYSIZE(path)) {
    throw std::runtime_error("A Windows smoke result path is required.");
  }
  std::ofstream result{std::filesystem::path{path}};
  result << winrt::to_string(message) << '\n';
  if (!result) {
    throw std::runtime_error("Could not write the Windows smoke result.");
  }
}
