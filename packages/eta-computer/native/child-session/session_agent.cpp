#include "session_agent.h"

#include "capture_png.h"
#include "json_util.h"

#include <oleauto.h>
#include <tlhelp32.h>
#include <uiautomation.h>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cwctype>
#include <set>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

namespace eta_cs {
namespace {

std::wstring quoteWinArg(const std::wstring& arg) {
  if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) {
    return arg;
  }
  std::wstring out = L"\"";
  size_t backslashes = 0;
  for (wchar_t ch : arg) {
    if (ch == L'\\') {
      ++backslashes;
    } else if (ch == L'"') {
      out.append(backslashes * 2 + 1, L'\\');
      out.push_back(L'"');
      backslashes = 0;
    } else {
      out.append(backslashes, L'\\');
      backslashes = 0;
      out.push_back(ch);
    }
  }
  out.append(backslashes * 2, L'\\');
  out.push_back(L'"');
  return out;
}

std::wstring getWindowTitleW(HWND hwnd) {
  if (!hwnd || !IsWindow(hwnd)) return {};
  int len = GetWindowTextLengthW(hwnd);
  if (len <= 0) return {};
  std::wstring buf(static_cast<size_t>(len + 1), L'\0');
  int copied = GetWindowTextW(hwnd, buf.data(), len + 1);
  if (copied <= 0) return {};
  buf.resize(static_cast<size_t>(copied));
  return buf;
}

std::wstring getWindowClassW(HWND hwnd) {
  wchar_t buf[256]{};
  int len = GetClassNameW(hwnd, buf, 256);
  if (len <= 0) return {};
  return std::wstring(buf, static_cast<size_t>(len));
}

std::set<DWORD> collectProcessTree(DWORD rootPid) {
  std::set<DWORD> tree;
  if (rootPid == 0) return tree;
  tree.insert(rootPid);

  UniqueHandle snap(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
  if (!snap.valid()) return tree;

  std::vector<std::pair<DWORD, DWORD>> edges;
  PROCESSENTRY32W pe{};
  pe.dwSize = sizeof(pe);
  if (Process32FirstW(snap.get(), &pe)) {
    do {
      edges.emplace_back(pe.th32ParentProcessID, pe.th32ProcessID);
    } while (Process32NextW(snap.get(), &pe));
  }

  bool changed = true;
  while (changed) {
    changed = false;
    for (const auto& [parentPid, childPid] : edges) {
      if (tree.count(parentPid) && !tree.count(childPid)) {
        tree.insert(childPid);
        changed = true;
      }
    }
  }
  return tree;
}

struct WindowCandidate {
  HWND hwnd = nullptr;
  DWORD pid = 0;
  int area = 0;
  std::wstring title;
};

HWND findBestWindowForProcessTree(const std::set<DWORD>& pids, DWORD* outPid = nullptr) {
  struct Ctx {
    const std::set<DWORD>* pids;
    WindowCandidate best;
  } ctx{&pids, {}};

  EnumWindows(
      [](HWND hwnd, LPARAM lparam) -> BOOL {
        auto* c = reinterpret_cast<Ctx*>(lparam);
        if (!IsWindowVisible(hwnd)) return TRUE;
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (!c->pids->empty() && !c->pids->count(pid)) return TRUE;
        std::wstring cls = getWindowClassW(hwnd);
        if (cls == L"Progman" || cls == L"WorkerW" || cls == L"Shell_TrayWnd" ||
            cls == L"IME" || cls == L"MSCTFIME UI") {
          return TRUE;
        }
        RECT r{};
        if (!GetWindowRect(hwnd, &r)) return TRUE;
        int w = r.right - r.left;
        int h = r.bottom - r.top;
        if (w < 64 || h < 48) return TRUE;
        int area = w * h;
        if (area > c->best.area) {
          c->best.hwnd = hwnd;
          c->best.pid = pid;
          c->best.area = area;
          c->best.title = getWindowTitleW(hwnd);
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  if (outPid && ctx.best.hwnd) *outPid = ctx.best.pid;
  return ctx.best.hwnd;
}

// ---------------------------------------------------------------------------
// Real SendInput helpers (runs strictly inside Child Session's WinSta0\Default)
// ---------------------------------------------------------------------------

void toAbsoluteMouseCoords(int px, int py, LONG& absX, LONG& absY) {
  int sw = std::max(1, GetSystemMetrics(SM_CXSCREEN));
  int sh = std::max(1, GetSystemMetrics(SM_CYSCREEN));
  int cx = std::clamp(px, 0, sw - 1);
  int cy = std::clamp(py, 0, sh - 1);
  absX = static_cast<LONG>(
      std::llround((static_cast<double>(cx) * 65535.0) / std::max(1, sw - 1)));
  absY = static_cast<LONG>(
      std::llround((static_cast<double>(cy) * 65535.0) / std::max(1, sh - 1)));
}

void sendMouseMove(int x, int y) {
  INPUT inp{};
  inp.type = INPUT_MOUSE;
  toAbsoluteMouseCoords(x, y, inp.mi.dx, inp.mi.dy);
  inp.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;
  SendInput(1, &inp, sizeof(INPUT));
}

void sendMouseButton(const std::string& button, bool down, int x, int y) {
  INPUT inp{};
  inp.type = INPUT_MOUSE;
  toAbsoluteMouseCoords(x, y, inp.mi.dx, inp.mi.dy);
  DWORD flag = 0;
  if (button == "right") {
    flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
  } else if (button == "middle") {
    flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
  } else {
    flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
  }
  inp.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | flag;
  SendInput(1, &inp, sizeof(INPUT));
}

void sendMouseClick(const std::string& button, int x, int y, bool doubleClick) {
  sendMouseMove(x, y);
  Sleep(6);
  auto tap = [&]() {
    sendMouseButton(button, true, x, y);
    Sleep(12);
    sendMouseButton(button, false, x, y);
  };
  tap();
  if (doubleClick) {
    Sleep(40);
    tap();
  }
}

void sendMouseDrag(int fromX, int fromY, int toX, int toY) {
  sendMouseMove(fromX, fromY);
  Sleep(10);
  sendMouseButton("left", true, fromX, fromY);
  Sleep(12);
  constexpr int kSteps = 12;
  for (int i = 1; i <= kSteps; ++i) {
    int x = fromX + ((toX - fromX) * i) / kSteps;
    int y = fromY + ((toY - fromY) * i) / kSteps;
    sendMouseMove(x, y);
    Sleep(8);
  }
  sendMouseButton("left", false, toX, toY);
}

void sendMouseWheel(int x, int y, int deltaX, int deltaY) {
  sendMouseMove(x, y);
  Sleep(4);
  if (deltaY != 0) {
    // Convention: positive deltaY scrolls down; Win32 WHEEL_DELTA negative scrolls down.
    int clicks = deltaY;
    if (std::abs(clicks) < 60) {
      clicks = (deltaY > 0 ? 1 : -1) * WHEEL_DELTA;
    }
    INPUT inp{};
    inp.type = INPUT_MOUSE;
    inp.mi.dwFlags = MOUSEEVENTF_WHEEL;
    inp.mi.mouseData = static_cast<DWORD>(-clicks);
    SendInput(1, &inp, sizeof(INPUT));
  }
  if (deltaX != 0) {
    int clicks = deltaX;
    if (std::abs(clicks) < 60) {
      clicks = (deltaX > 0 ? 1 : -1) * WHEEL_DELTA;
    }
    INPUT inp{};
    inp.type = INPUT_MOUSE;
    inp.mi.dwFlags = MOUSEEVENTF_HWHEEL;
    inp.mi.mouseData = static_cast<DWORD>(clicks);
    SendInput(1, &inp, sizeof(INPUT));
  }
}

void sendVk(WORD vk, bool down) {
  INPUT inp{};
  inp.type = INPUT_KEYBOARD;
  inp.ki.wVk = vk;
  inp.ki.wScan = static_cast<WORD>(MapVirtualKeyW(vk, MAPVK_VK_TO_VSC));
  DWORD flags = down ? 0 : KEYEVENTF_KEYUP;
  switch (vk) {
    case VK_INSERT:
    case VK_DELETE:
    case VK_HOME:
    case VK_END:
    case VK_PRIOR:
    case VK_NEXT:
    case VK_LEFT:
    case VK_RIGHT:
    case VK_UP:
    case VK_DOWN:
    case VK_LWIN:
    case VK_RWIN:
    case VK_RCONTROL:
    case VK_RMENU:
      flags |= KEYEVENTF_EXTENDEDKEY;
      break;
    default:
      break;
  }
  inp.ki.dwFlags = flags;
  SendInput(1, &inp, sizeof(INPUT));
}

void sendUnicodeText(const std::wstring& text, bool submit) {
  std::vector<INPUT> inputs;
  inputs.reserve(text.size() * 2 + (submit ? 2 : 0));
  for (wchar_t ch : text) {
    if (ch == L'\r') continue;
    if (ch == L'\n') {
      INPUT down{};
      down.type = INPUT_KEYBOARD;
      down.ki.wVk = VK_RETURN;
      INPUT up = down;
      up.ki.dwFlags = KEYEVENTF_KEYUP;
      inputs.push_back(down);
      inputs.push_back(up);
      continue;
    }
    INPUT down{};
    down.type = INPUT_KEYBOARD;
    down.ki.wScan = ch;
    down.ki.dwFlags = KEYEVENTF_UNICODE;
    INPUT up = down;
    up.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
    inputs.push_back(down);
    inputs.push_back(up);
  }
  if (submit) {
    INPUT down{};
    down.type = INPUT_KEYBOARD;
    down.ki.wVk = VK_RETURN;
    INPUT up = down;
    up.ki.dwFlags = KEYEVENTF_KEYUP;
    inputs.push_back(down);
    inputs.push_back(up);
  }
  if (!inputs.empty()) {
    SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT));
  }
}

std::string toLowerAscii(std::string s) {
  for (char& c : s) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }
  return s;
}

WORD mapKeyTokenToVk(const std::string& rawToken, bool* needsShift = nullptr) {
  std::string tok = toLowerAscii(rawToken);
  if (tok == "ctrl" || tok == "control") return VK_CONTROL;
  if (tok == "shift") return VK_SHIFT;
  if (tok == "alt" || tok == "option") return VK_MENU;
  if (tok == "meta" || tok == "win" || tok == "super" || tok == "cmd") {
    return VK_LWIN;
  }
  if (tok == "enter" || tok == "return") return VK_RETURN;
  if (tok == "esc" || tok == "escape") return VK_ESCAPE;
  if (tok == "tab") return VK_TAB;
  if (tok == "backspace" || tok == "bksp") return VK_BACK;
  if (tok == "delete" || tok == "del") return VK_DELETE;
  if (tok == "insert" || tok == "ins") return VK_INSERT;
  if (tok == "space" || tok == "spacebar" || rawToken == " ") return VK_SPACE;
  if (tok == "up" || tok == "arrowup") return VK_UP;
  if (tok == "down" || tok == "arrowdown") return VK_DOWN;
  if (tok == "left" || tok == "arrowleft") return VK_LEFT;
  if (tok == "right" || tok == "arrowright") return VK_RIGHT;
  if (tok == "home") return VK_HOME;
  if (tok == "end") return VK_END;
  if (tok == "pageup" || tok == "pgup") return VK_PRIOR;
  if (tok == "pagedown" || tok == "pgdn") return VK_NEXT;
  if (tok == "capslock") return VK_CAPITAL;
  if (tok == "printscreen") return VK_SNAPSHOT;
  if (tok.size() >= 2 && tok[0] == 'f') {
    try {
      int n = std::stoi(tok.substr(1));
      if (n >= 1 && n <= 24) return static_cast<WORD>(VK_F1 + (n - 1));
    } catch (...) {
    }
  }
  if (rawToken.size() == 1) {
    unsigned char ch = static_cast<unsigned char>(rawToken[0]);
    if (ch >= 'a' && ch <= 'z') return static_cast<WORD>('A' + (ch - 'a'));
    if (ch >= 'A' && ch <= 'Z') return static_cast<WORD>(ch);
    if (ch >= '0' && ch <= '9') return static_cast<WORD>(ch);
    SHORT vkScan = VkKeyScanW(static_cast<wchar_t>(ch));
    if (vkScan != -1) {
      if (needsShift && ((vkScan >> 8) & 1)) *needsShift = true;
      return static_cast<WORD>(vkScan & 0xFF);
    }
  }
  return 0;
}

void sendKeyChord(const std::string& chord) {
  if (chord.empty()) return;
  std::vector<std::string> parts;
  std::string cur;
  for (size_t i = 0; i < chord.size(); ++i) {
    if (chord[i] == '+' && !cur.empty()) {
      parts.push_back(cur);
      cur.clear();
    } else if (chord[i] != ' ' || cur.empty()) {
      cur.push_back(chord[i]);
    }
  }
  if (!cur.empty()) parts.push_back(cur);
  if (parts.empty()) return;

  std::vector<WORD> mods;
  WORD primary = 0;
  bool shiftForSymbol = false;

  for (size_t i = 0; i < parts.size(); ++i) {
    const std::string& p = parts[i];
    bool isLast = (i + 1 == parts.size());
    WORD vk = mapKeyTokenToVk(p, isLast ? &shiftForSymbol : nullptr);
    if (vk == 0) continue;
    if (!isLast && (vk == VK_CONTROL || vk == VK_SHIFT || vk == VK_MENU ||
                    vk == VK_LWIN)) {
      mods.push_back(vk);
    } else if (isLast) {
      primary = vk;
    } else {
      mods.push_back(vk);
    }
  }

  if (shiftForSymbol &&
      std::find(mods.begin(), mods.end(), VK_SHIFT) == mods.end()) {
    mods.push_back(VK_SHIFT);
  }

  for (WORD m : mods) {
    sendVk(m, true);
    Sleep(4);
  }
  if (primary != 0) {
    sendVk(primary, true);
    Sleep(10);
    sendVk(primary, false);
  }
  for (auto it = mods.rbegin(); it != mods.rend(); ++it) {
    Sleep(4);
    sendVk(*it, false);
  }
}

// ---------------------------------------------------------------------------
// Isolated Child Session Clipboard (WinSta0 of Child Session ONLY; RDP has RedirectClipboard=FALSE)
// ---------------------------------------------------------------------------

std::string readChildClipboardText() {
  if (!OpenClipboard(nullptr)) return {};
  std::string result;
  HANDLE hData = GetClipboardData(CF_UNICODETEXT);
  if (hData) {
    const wchar_t* text = static_cast<const wchar_t*>(GlobalLock(hData));
    if (text) {
      result = wideToUtf8(std::wstring(text));
      GlobalUnlock(hData);
    }
  }
  CloseClipboard();
  return result;
}

bool writeChildClipboardText(const std::string& utf8) {
  std::wstring wide = utf8ToWide(utf8);
  if (!OpenClipboard(nullptr)) return false;
  EmptyClipboard();
  size_t bytes = (wide.size() + 1) * sizeof(wchar_t);
  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
  if (!hMem) {
    CloseClipboard();
    return false;
  }
  void* dst = GlobalLock(hMem);
  if (!dst) {
    GlobalFree(hMem);
    CloseClipboard();
    return false;
  }
  std::memcpy(dst, wide.c_str(), bytes);
  GlobalUnlock(hMem);
  if (!SetClipboardData(CF_UNICODETEXT, hMem)) {
    GlobalFree(hMem);
    CloseClipboard();
    return false;
  }
  CloseClipboard();
  return true;
}

// ---------------------------------------------------------------------------
// In-Session #32770 File Dialog Detection & UI Automation Completion
// ---------------------------------------------------------------------------

struct FoundDialog {
  HWND hwnd = nullptr;
  DWORD pid = 0;
  std::wstring title;
  std::string mode;  // "save" | "open_single"
};

bool findModalFileDialog(DWORD rootPid, FoundDialog& out) {
  std::set<DWORD> pids = collectProcessTree(rootPid);
  struct Ctx {
    const std::set<DWORD>* pids;
    FoundDialog found;
  } ctx{&pids, {}};

  EnumWindows(
      [](HWND hwnd, LPARAM lparam) -> BOOL {
        auto* c = reinterpret_cast<Ctx*>(lparam);
        if (!IsWindowVisible(hwnd)) return TRUE;
        if (getWindowClassW(hwnd) != L"#32770") return TRUE;
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (!c->pids->empty() && !c->pids->count(pid)) return TRUE;

        // Verify it looks like a Common File Dialog (has edit 1148/1152 or confirm button 1).
        HWND confirmBtn = GetDlgItem(hwnd, 1);
        HWND editCtrl = GetDlgItem(hwnd, 1148);
        if (!editCtrl) editCtrl = GetDlgItem(hwnd, 1152);
        if (!confirmBtn && !editCtrl) {
          // Modern IFileDialog nests ComboBoxEx32 -> ComboBox -> Edit inside DUIViewWndClassName.
          HWND nested = FindWindowExW(hwnd, nullptr, L"ComboBoxEx32", nullptr);
          if (!nested) return TRUE;
        }

        std::wstring title = getWindowTitleW(hwnd);
        std::wstring lower = title;
        for (wchar_t& ch : lower) ch = static_cast<wchar_t>(std::towlower(ch));
        bool isSave = lower.find(L"save") != std::wstring::npos ||
                      lower.find(L"export") != std::wstring::npos ||
                      lower.find(L"\u4fdd\u5b58") != std::wstring::npos ||
                      lower.find(L"\u53e6\u5b58") != std::wstring::npos;

        c->found.hwnd = hwnd;
        c->found.pid = pid;
        c->found.title = title;
        c->found.mode = isSave ? "save" : "open_single";
        return FALSE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  if (!ctx.found.hwnd) return false;
  out = ctx.found;
  return true;
}

HWND findDialogEditWin32(HWND dialog) {
  HWND direct = GetDlgItem(dialog, 1148);
  if (direct) {
    HWND cb = FindWindowExW(direct, nullptr, L"ComboBox", nullptr);
    if (cb) {
      HWND ed = FindWindowExW(cb, nullptr, L"Edit", nullptr);
      if (ed) return ed;
    }
    HWND ed = FindWindowExW(direct, nullptr, L"Edit", nullptr);
    if (ed) return ed;
    return direct;
  }
  HWND legacy = GetDlgItem(dialog, 1152);
  if (legacy) return legacy;
  HWND cbe = FindWindowExW(dialog, nullptr, L"ComboBoxEx32", nullptr);
  if (cbe) {
    HWND cb = FindWindowExW(cbe, nullptr, L"ComboBox", nullptr);
    if (cb) {
      HWND ed = FindWindowExW(cb, nullptr, L"Edit", nullptr);
      if (ed) return ed;
    }
  }
  return nullptr;
}

bool confirmOverwriteIfAny(DWORD dialogPid) {
  Sleep(180);
  struct Ctx {
    DWORD pid;
    bool confirmed = false;
  } ctx{dialogPid, false};

  EnumWindows(
      [](HWND hwnd, LPARAM lparam) -> BOOL {
        auto* c = reinterpret_cast<Ctx*>(lparam);
        if (!IsWindowVisible(hwnd)) return TRUE;
        if (getWindowClassW(hwnd) != L"#32770") return TRUE;
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (c->pid != 0 && pid != c->pid) return TRUE;
        HWND yesBtn = GetDlgItem(hwnd, IDYES);
        if (yesBtn) {
          SendMessageW(yesBtn, BM_CLICK, 0, 0);
          c->confirmed = true;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  return ctx.confirmed;
}

bool completeFileDialogUiaOrWin32(HWND dialog,
                                  const std::wstring& valueText,
                                  const std::wstring& editAutomationId,
                                  const std::wstring& confirmButtonId,
                                  bool autoConfirmOverwrite,
                                  bool& overwriteConfirmed) {
  overwriteConfirmed = false;
  if (!dialog || !IsWindow(dialog)) return false;

  DWORD dialogPid = 0;
  GetWindowThreadProcessId(dialog, &dialogPid);

  bool uiaCompleted = false;
  ComPtr<IUIAutomation> uia;
  if (SUCCEEDED(CoCreateInstance(CLSID_CUIAutomation, nullptr,
                                 CLSCTX_INPROC_SERVER,
                                 IID_PPV_ARGS(uia.put()))) &&
      uia) {
    ComPtr<IUIAutomationElement> root;
    if (SUCCEEDED(uia->ElementFromHandle(dialog, root.put())) && root) {
      auto findByAutoId = [&](const std::wstring& autoId)
          -> ComPtr<IUIAutomationElement> {
        ComPtr<IUIAutomationElement> elem;
        VARIANT v{};
        v.vt = VT_BSTR;
        v.bstrVal = SysAllocString(autoId.c_str());
        ComPtr<IUIAutomationCondition> cond;
        if (SUCCEEDED(uia->CreatePropertyCondition(UIA_AutomationIdPropertyId,
                                                   v, cond.put())) &&
            cond) {
          root->FindFirst(TreeScope_Descendants, cond.get(), elem.put());
        }
        VariantClear(&v);
        return elem;
      };

      ComPtr<IUIAutomationElement> editElem =
          findByAutoId(editAutomationId.empty() ? L"1148" : editAutomationId);
      if (!editElem) editElem = findByAutoId(L"FileNameControlHost");
      if (!editElem) editElem = findByAutoId(L"1152");

      ComPtr<IUIAutomationElement> confirmElem =
          findByAutoId(confirmButtonId.empty() ? L"1" : confirmButtonId);

      if (editElem) {
        ComPtr<IUIAutomationValuePattern> valPat;
        if (SUCCEEDED(editElem->GetCurrentPatternAs(
                UIA_ValuePatternId, IID_PPV_ARGS(valPat.put()))) &&
            valPat) {
          BSTR bstrVal = SysAllocString(valueText.c_str());
          HRESULT hrSet = valPat->SetValue(bstrVal);
          SysFreeString(bstrVal);
          if (SUCCEEDED(hrSet)) {
            if (confirmElem) {
              ComPtr<IUIAutomationInvokePattern> invPat;
              if (SUCCEEDED(confirmElem->GetCurrentPatternAs(
                      UIA_InvokePatternId, IID_PPV_ARGS(invPat.put()))) &&
                  invPat) {
                uiaCompleted = SUCCEEDED(invPat->Invoke());
              }
            }
            if (!uiaCompleted) {
              PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), 0);
              uiaCompleted = true;
            }
          }
        }
      }
    }
  }

  if (!uiaCompleted) {
    HWND editHwnd = findDialogEditWin32(dialog);
    if (!editHwnd) return false;
    SendMessageW(editHwnd, WM_SETTEXT, 0,
                 reinterpret_cast<LPARAM>(valueText.c_str()));
    HWND okBtn = GetDlgItem(dialog, IDOK);
    if (okBtn) {
      SendMessageW(okBtn, BM_CLICK, 0, 0);
    } else {
      PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), 0);
    }
  }

  if (autoConfirmOverwrite) {
    overwriteConfirmed = confirmOverwriteIfAny(dialogPid);
  }
  return true;
}

}  // namespace

int runSessionAgent(const std::wstring& pipeName) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  HRESULT hrCom = CoInitializeEx(nullptr, COINIT_MULTITHREADED);

  // Connect to the host's per-session named pipe with retry.
  UniqueHandle pipe;
  for (int attempt = 0; attempt < 100; ++attempt) {
    HANDLE h = CreateFileW(pipeName.c_str(), GENERIC_READ | GENERIC_WRITE, 0,
                           nullptr, OPEN_EXISTING, 0, nullptr);
    if (h != INVALID_HANDLE_VALUE) {
      pipe.reset(h);
      break;
    }
    DWORD err = GetLastError();
    if (err == ERROR_PIPE_BUSY) {
      WaitNamedPipeW(pipeName.c_str(), 100);
    } else {
      Sleep(50);
    }
  }

  if (!pipe.valid()) {
    if (SUCCEEDED(hrCom)) CoUninitialize();
    return 2;
  }

  DWORD sessionId = 0;
  ProcessIdToSessionId(GetCurrentProcessId(), &sessionId);

  DesktopCapturer capturer;
  DWORD trackedPid = 0;
  HWND trackedHwnd = nullptr;
  std::string trackedTitle;

  std::string readBuf;
  std::string line;
  while (readPipeLine(pipe.get(), readBuf, line)) {
    if (line.empty()) continue;

    Json req;
    std::string parseErr;
    if (!Json::parse(line, req, &parseErr) || !req.isObject()) {
      Json err = Json::object();
      err["ok"] = false;
      err["error"] = "Invalid JSON: " + parseErr;
      writePipeLine(pipe.get(), err.dump());
      continue;
    }

    const std::string op = req.get("op").asString();
    Json resp = Json::object();

    if (op == "ping") {
      resp["ok"] = true;
      resp["sessionId"] = static_cast<uint32_t>(sessionId);
      resp["pid"] = static_cast<uint32_t>(GetCurrentProcessId());
      Json vp = Json::object();
      vp["width"] = GetSystemMetrics(SM_CXSCREEN);
      vp["height"] = GetSystemMetrics(SM_CYSCREEN);
      vp["scaleFactor"] = 1;
      resp["viewport"] = std::move(vp);
      resp["captureMethod"] = capturer.activeMethod();
    } else if (op == "launch") {
      std::wstring target = utf8ToWide(req.get("target").asString());
      std::wstring cwd = utf8ToWide(req.get("cwd").asString());
      std::wstring cmdLine = quoteWinArg(target);
      if (req.get("args").isArray()) {
        for (const auto& a : req.get("args").asArray()) {
          cmdLine.push_back(L' ');
          cmdLine += quoteWinArg(utf8ToWide(a.asString()));
        }
      }

      STARTUPINFOW si{};
      si.cb = sizeof(si);
      si.dwFlags = STARTF_USESHOWWINDOW;
      si.wShowWindow = SW_SHOWNORMAL;
      PROCESS_INFORMATION pi{};

      std::vector<wchar_t> mutableCmd(cmdLine.begin(), cmdLine.end());
      mutableCmd.push_back(L'\0');

      BOOL created = CreateProcessW(
          nullptr, mutableCmd.data(), nullptr, nullptr, FALSE,
          CREATE_NEW_PROCESS_GROUP, nullptr,
          cwd.empty() ? nullptr : cwd.c_str(), &si, &pi);
      if (!created) {
        resp["ok"] = false;
        resp["code"] = "launch_failed";
        resp["win32Error"] = static_cast<uint32_t>(GetLastError());
        resp["error"] = "CreateProcessW failed inside child session";
      } else {
        WaitForInputIdle(pi.hProcess, 2500);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);

        trackedPid = pi.dwProcessId;
        trackedHwnd = nullptr;

        // Wait briefly for a visible window from this process tree.
        DWORD foundPid = trackedPid;
        for (int i = 0; i < 40; ++i) {
          auto tree = collectProcessTree(trackedPid);
          HWND h = findBestWindowForProcessTree(tree, &foundPid);
          if (h) {
            trackedHwnd = h;
            trackedPid = foundPid;
            break;
          }
          Sleep(75);
        }

        if (trackedHwnd && IsWindow(trackedHwnd)) {
          ShowWindow(trackedHwnd, SW_RESTORE);
          SetForegroundWindow(trackedHwnd);
          trackedTitle = wideToUtf8(getWindowTitleW(trackedHwnd));
        } else {
          trackedTitle = req.get("title").isString() ? req.get("title").asString()
                                                     : req.get("target").asString();
        }

        resp["ok"] = true;
        resp["pid"] = static_cast<uint32_t>(trackedPid);
        resp["hwnd"] = formatHexPtr(reinterpret_cast<uintptr_t>(trackedHwnd));
        resp["title"] = trackedTitle;
        Json vp = Json::object();
        vp["width"] = GetSystemMetrics(SM_CXSCREEN);
        vp["height"] = GetSystemMetrics(SM_CYSCREEN);
        vp["scaleFactor"] = 1;
        resp["viewport"] = std::move(vp);
      }
    } else if (op == "capture") {
      CapturedFrame frame;
      std::string capErr;
      if (!capturer.capture(frame, &capErr)) {
        resp["ok"] = false;
        resp["error"] = capErr.empty() ? "Capture failed" : capErr;
      } else {
        HWND fg = GetForegroundWindow();
        std::wstring liveTitle =
            (fg && IsWindow(fg)) ? getWindowTitleW(fg) : L"";
        if (liveTitle.empty() && trackedHwnd && IsWindow(trackedHwnd)) {
          liveTitle = getWindowTitleW(trackedHwnd);
        }
        if (!liveTitle.empty()) {
          trackedTitle = wideToUtf8(liveTitle);
        }

        resp["ok"] = true;
        resp["mimeType"] = "image/png";
        resp["pngBase64"] = base64Encode(frame.png.data(), frame.png.size());
        resp["captureMethod"] = frame.method;
        resp["title"] = trackedTitle;
        Json vp = Json::object();
        vp["width"] = frame.width;
        vp["height"] = frame.height;
        vp["scaleFactor"] = 1;
        resp["viewport"] = std::move(vp);
      }
    } else if (op == "input") {
      const Json& msg = req.get("message");
      const std::string type = msg.get("type").asString();
      if (type == "mouse_move") {
        sendMouseMove(msg.get("x").asInt(), msg.get("y").asInt());
        resp["ok"] = true;
      } else if (type == "mouse_click") {
        std::string button =
            msg.get("button").isString() ? msg.get("button").asString() : "left";
        sendMouseClick(button, msg.get("x").asInt(), msg.get("y").asInt(),
                       msg.get("doubleClick").asBool(false));
        resp["ok"] = true;
      } else if (type == "mouse_drag") {
        sendMouseDrag(msg.get("fromX").asInt(), msg.get("fromY").asInt(),
                      msg.get("toX").asInt(), msg.get("toY").asInt());
        resp["ok"] = true;
      } else if (type == "mouse_wheel") {
        sendMouseWheel(msg.get("x").asInt(), msg.get("y").asInt(),
                       msg.get("deltaX").asInt(0), msg.get("deltaY").asInt(0));
        resp["ok"] = true;
      } else if (type == "char_text") {
        sendUnicodeText(utf8ToWide(msg.get("text").asString()),
                        msg.get("submit").asBool(false));
        resp["ok"] = true;
      } else if (type == "key") {
        sendKeyChord(msg.get("key").asString());
        resp["ok"] = true;
      } else {
        resp["ok"] = false;
        resp["error"] = "Unsupported input message type: " + type;
      }
    } else if (op == "clipboard_read") {
      resp["ok"] = true;
      resp["text"] = readChildClipboardText();
    } else if (op == "clipboard_write") {
      bool ok = writeChildClipboardText(req.get("text").asString());
      resp["ok"] = ok;
      if (!ok) resp["error"] = "Failed to write isolated child-session clipboard";
    } else if (op == "find_dialog") {
      DWORD rootPid = static_cast<DWORD>(
          req.get("rootPid").isNumber() ? req.get("rootPid").asUInt64()
                                        : trackedPid);
      FoundDialog dlg;
      if (findModalFileDialog(rootPid, dlg)) {
        resp["ok"] = true;
        resp["found"] = true;
        Json d = Json::object();
        d["hwnd"] = formatHexPtr(reinterpret_cast<uintptr_t>(dlg.hwnd));
        d["pid"] = static_cast<uint32_t>(dlg.pid);
        d["title"] = wideToUtf8(dlg.title);
        d["className"] = "#32770";
        d["mode"] = dlg.mode;
        resp["dialog"] = std::move(d);
      } else {
        resp["ok"] = true;
        resp["found"] = false;
      }
    } else if (op == "complete_dialog") {
      HWND dlgHwnd = nullptr;
      if (req.get("hwnd").isString()) {
        dlgHwnd = reinterpret_cast<HWND>(
            static_cast<uintptr_t>(parseHwndValue(req.get("hwnd").asString())));
      } else if (req.get("hwnd").isNumber()) {
        dlgHwnd = reinterpret_cast<HWND>(
            static_cast<uintptr_t>(req.get("hwnd").asUInt64()));
      }
      bool overwriteConfirmed = false;
      bool completed = completeFileDialogUiaOrWin32(
          dlgHwnd, utf8ToWide(req.get("valueText").asString()),
          utf8ToWide(req.get("editAutomationId").asString()),
          utf8ToWide(req.get("confirmButtonAutomationId").asString()),
          req.get("autoConfirmOverwrite").asBool(true), overwriteConfirmed);
      resp["ok"] = true;
      resp["completed"] = completed;
      resp["overwriteConfirmed"] = overwriteConfirmed;
    } else if (op == "terminate") {
      // ONLY invoked after explicit user confirmation (`endApp: true`).
      DWORD pid = static_cast<DWORD>(
          req.get("pid").isNumber() ? req.get("pid").asUInt64() : trackedPid);
      bool ended = false;
      if (pid != 0 && pid != GetCurrentProcessId()) {
        UniqueHandle hProc(OpenProcess(PROCESS_TERMINATE, FALSE, pid));
        if (hProc.valid()) {
          ended = TerminateProcess(hProc.get(), 0) != FALSE;
        }
      }
      if (pid == trackedPid) {
        trackedPid = 0;
        trackedHwnd = nullptr;
      }
      resp["ok"] = true;
      resp["ended"] = ended;
    } else if (op == "detach") {
      // Respect AGENTS.md: detach releases bookkeeping and NEVER terminates user apps.
      trackedPid = 0;
      trackedHwnd = nullptr;
      resp["ok"] = true;
      resp["ended"] = false;
    } else if (op == "shutdown") {
      resp["ok"] = true;
      resp["ended"] = false;
      writePipeLine(pipe.get(), resp.dump());
      break;
    } else {
      resp["ok"] = false;
      resp["error"] = "Unknown session-agent op: " + op;
    }

    if (!writePipeLine(pipe.get(), resp.dump())) {
      break;
    }
  }

  if (SUCCEEDED(hrCom)) CoUninitialize();
  return 0;
}

}  // namespace eta_cs
