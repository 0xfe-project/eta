#pragma once

#include <string>

namespace eta_cs {

// Entry point for `--session-agent --pipe "\\.\pipe\..."` running INSIDE the Windows Child Session.
// Connects to the host's named pipe and serves JSON-line RPC commands until the pipe closes or
// "shutdown" is received. Never terminates user applications on disconnect or shutdown.
int runSessionAgent(const std::wstring& pipeName);

}  // namespace eta_cs
