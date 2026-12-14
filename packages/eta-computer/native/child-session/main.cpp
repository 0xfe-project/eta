#include "json_util.h"
#include "rdp_host.h"
#include "session_agent.h"

#include <fcntl.h>
#include <io.h>

#include <cstdio>
#include <iostream>
#include <string>

int wmain(int argc, wchar_t** argv) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  SetConsoleCP(CP_UTF8);
  SetConsoleOutputCP(CP_UTF8);
  setvbuf(stdout, nullptr, _IONBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);

  if (argc < 2) {
    eta_cs::Json err = eta_cs::Json::object();
    err["ok"] = false;
    err["error"] =
        "Usage: eta-child-session-host.exe <--probe | --enable | --self-test | --host | --session-agent --pipe <name>>";
    std::cout << err.dump() << "\n";
    return 1;
  }

  std::wstring mode = argv[1];

  if (mode == L"--probe") {
    eta_cs::Json res = eta_cs::probeChildSessionCapabilities();
    std::cout << res.dump() << "\n";
    return 0;
  }

  if (mode == L"--enable") {
    eta_cs::Json res = eta_cs::enableChildSessionsApi();
    std::cout << res.dump() << "\n";
    return res.get("ok").asBool(false) ? 0 : 1;
  }

  if (mode == L"--self-test") {
    eta_cs::Json res = eta_cs::runSelfTest();
    std::cout << res.dump() << "\n";
    return res.get("ok").asBool(false) ? 0 : 1;
  }

  if (mode == L"--host") {
    return eta_cs::runHostLoop();
  }

  if (mode == L"--session-agent") {
    std::wstring pipeName;
    for (int i = 2; i < argc; ++i) {
      if (std::wstring(argv[i]) == L"--pipe" && i + 1 < argc) {
        pipeName = argv[i + 1];
        ++i;
      }
    }
    if (pipeName.empty()) {
      return 2;
    }
    return eta_cs::runSessionAgent(pipeName);
  }

  eta_cs::Json err = eta_cs::Json::object();
  err["ok"] = false;
  err["error"] = "Unknown mode: " + eta_cs::wideToUtf8(mode);
  std::cout << err.dump() << "\n";
  return 1;
}
