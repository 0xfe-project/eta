#pragma once

#include "json_util.h"

#include <string>

namespace eta_cs {

// Probes WTS Child Session readiness, Windows edition, TermService status, elevation, and mstscax COM.
Json probeChildSessionCapabilities();

// Calls WTSIsChildSessionsEnabled / WTSEnableChildSessions(TRUE) and returns structured status JSON.
Json enableChildSessionsApi();

// Runs live Win32/COM/WIC/NamedPipe self-verification (works on Windows Home as well as Pro/Enterprise).
Json runSelfTest();

// Runs the long-lived `--host` UTF-8 JSON-Lines loop managing a Windows Child Session via mstscax.dll.
int runHostLoop();

}  // namespace eta_cs
