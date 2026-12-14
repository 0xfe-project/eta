#include "rdp_host.h"

#include "capture_png.h"
#include "json_util.h"

#include <dwmapi.h>
#include <olectl.h>
#include <sddl.h>
#include <taskschd.h>
#include <wtsapi32.h>

#pragma warning(push)
#pragma warning(disable : 4192 4471)
#import "mstscax.dll" no_namespace named_guids raw_interfaces_only
#pragma warning(pop)

#include <atomic>
#include <condition_variable>
#include <cstdio>
#include <functional>
#include <iostream>
#include <mutex>
#include <queue>
#include <random>
#include <string>
#include <thread>
#include <vector>

namespace eta_cs {
namespace {

constexpr UINT WM_ETA_RUN_TASK = WM_APP + 101;

// ---------------------------------------------------------------------------
// Helpers: executable path, registry edition, elevation, TermService status
// ---------------------------------------------------------------------------

std::wstring getSelfExecutablePath() {
  std::wstring buf(32768, L'\0');
  DWORD len = GetModuleFileNameW(nullptr, buf.data(),
                                 static_cast<DWORD>(buf.size()));
  buf.resize(len);
  return buf;
}

std::wstring getDirName(const std::wstring& filePath) {
  size_t pos = filePath.find_last_of(L"\\/");
  if (pos == std::wstring::npos) return {};
  return filePath.substr(0, pos);
}

std::string queryWindowsEditionId() {
  HKEY key = nullptr;
  if (RegOpenKeyExW(HKEY_LOCAL_MACHINE,
                    L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", 0,
                    KEY_READ, &key) != ERROR_SUCCESS) {
    return {};
  }
  wchar_t buf[256]{};
  DWORD size = sizeof(buf);
  DWORD type = 0;
  std::string out;
  if (RegQueryValueExW(key, L"EditionID", nullptr, &type,
                       reinterpret_cast<LPBYTE>(buf), &size) == ERROR_SUCCESS &&
      type == REG_SZ) {
    out = wideToUtf8(std::wstring(buf));
  }
  RegCloseKey(key);
  return out;
}

bool isWindowsHomeEditionId(const std::string& edition) {
  std::string lower;
  lower.reserve(edition.size());
  for (char c : edition) {
    lower.push_back(
        static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
  }
  return lower == "core" || lower == "coresinglelanguage" ||
         lower == "corecountryspecific" || lower == "coreconnected" ||
         lower == "coren" || lower == "home";
}

bool isProcessElevated() {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    return false;
  }
  TOKEN_ELEVATION elev{};
  DWORD size = 0;
  bool elevated =
      GetTokenInformation(token, TokenElevation, &elev, sizeof(elev), &size) &&
      elev.TokenIsElevated != 0;
  CloseHandle(token);
  return elevated;
}

std::string queryServiceStateString(const wchar_t* serviceName) {
  SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (!scm) return "unknown";
  SC_HANDLE svc = OpenServiceW(scm, serviceName, SERVICE_QUERY_STATUS);
  if (!svc) {
    CloseServiceHandle(scm);
    return "missing";
  }
  SERVICE_STATUS status{};
  std::string state = "unknown";
  if (QueryServiceStatus(svc, &status)) {
    switch (status.dwCurrentState) {
      case SERVICE_RUNNING: state = "running"; break;
      case SERVICE_STOPPED: state = "stopped"; break;
      case SERVICE_START_PENDING: state = "start_pending"; break;
      case SERVICE_STOP_PENDING: state = "stop_pending"; break;
      case SERVICE_PAUSED: state = "paused"; break;
      default: state = "other"; break;
    }
  }
  CloseServiceHandle(svc);
  CloseServiceHandle(scm);
  return state;
}

std::wstring getCurrentUserSidString() {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return {};
  DWORD needed = 0;
  GetTokenInformation(token, TokenUser, nullptr, 0, &needed);
  if (needed == 0) {
    CloseHandle(token);
    return {};
  }
  std::vector<uint8_t> buf(needed);
  std::wstring sidOut;
  if (GetTokenInformation(token, TokenUser, buf.data(), needed, &needed)) {
    auto* user = reinterpret_cast<TOKEN_USER*>(buf.data());
    LPWSTR sidStr = nullptr;
    if (ConvertSidToStringSidW(user->User.Sid, &sidStr) && sidStr) {
      sidOut = sidStr;
      LocalFree(sidStr);
    }
  }
  CloseHandle(token);
  return sidOut;
}

std::wstring generateRandomHex(size_t bytesCount = 12) {
  static constexpr wchar_t kHex[] = L"0123456789abcdef";
  std::random_device rd;
  std::wstring out;
  out.reserve(bytesCount * 2);
  for (size_t i = 0; i < bytesCount; ++i) {
    unsigned int v = rd() & 0xFFu;
    out.push_back(kHex[(v >> 4) & 0xFu]);
    out.push_back(kHex[v & 0xFu]);
  }
  return out;
}

// Creates a duplex Named Pipe restricted exclusively to the current user's SID.
UniqueHandle createUserOnlyNamedPipe(const std::wstring& pipeName) {
  SECURITY_ATTRIBUTES sa{};
  sa.nLength = sizeof(sa);
  sa.bInheritHandle = FALSE;

  PSECURITY_DESCRIPTOR sd = nullptr;
  std::wstring sid = getCurrentUserSidString();
  if (!sid.empty()) {
    std::wstring sddl = L"D:(A;;GA;;;" + sid + L")";
    if (ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.c_str(), SDDL_REVISION_1, &sd, nullptr)) {
      sa.lpSecurityDescriptor = sd;
    }
  }

  HANDLE h = CreateNamedPipeW(
      pipeName.c_str(), PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED,
      PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT, 1, 2 * 1024 * 1024,
      2 * 1024 * 1024, 0, sa.lpSecurityDescriptor ? &sa : nullptr);
  if (sd) LocalFree(sd);
  return UniqueHandle(h);
}

// Waits for a Win32 event while continuing to pump STA window messages so the hosted
// MsRdpClient ActiveX control never stalls during pipe waits.
bool waitEventPumpingMessages(HANDLE evt, DWORD timeoutMs) {
  ULONGLONG deadline = GetTickCount64() + timeoutMs;
  while (true) {
    MSG msg{};
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
    if (WaitForSingleObject(evt, 0) == WAIT_OBJECT_0) {
      return true;
    }
    ULONGLONG now = GetTickCount64();
    if (now >= deadline) return false;
    DWORD rem = static_cast<DWORD>(std::min<ULONGLONG>(deadline - now, 50));
    DWORD wait = MsgWaitForMultipleObjects(1, &evt, FALSE, rem, QS_ALLINPUT);
    if (wait == WAIT_OBJECT_0) return true;
  }
}

void cancelOverlappedSafely(HANDLE handle, OVERLAPPED* ov) {
  CancelIoEx(handle, ov);
  DWORD unused = 0;
  GetOverlappedResult(handle, ov, &unused, TRUE);
}

bool waitForPipeClient(HANDLE pipe, DWORD timeoutMs) {
  UniqueHandle evt(CreateEventW(nullptr, TRUE, FALSE, nullptr));
  if (!evt.valid()) return false;
  OVERLAPPED ov{};
  ov.hEvent = evt.get();
  BOOL ok = ConnectNamedPipe(pipe, &ov);
  if (ok) return true;
  DWORD err = GetLastError();
  if (err == ERROR_PIPE_CONNECTED) return true;
  if (err != ERROR_IO_PENDING) return false;

  if (waitEventPumpingMessages(evt.get(), timeoutMs)) {
    DWORD transferred = 0;
    return GetOverlappedResult(pipe, &ov, &transferred, FALSE) != FALSE;
  }
  cancelOverlappedSafely(pipe, &ov);
  return false;
}

bool writePipeLineOverlapped(HANDLE pipe, const std::string& jsonLine, DWORD timeoutMs = 20000) {
  std::string payload = jsonLine;
  payload.push_back('\n');
  size_t total = 0;
  UniqueHandle evt(CreateEventW(nullptr, TRUE, FALSE, nullptr));
  if (!evt.valid()) return false;

  while (total < payload.size()) {
    ResetEvent(evt.get());
    OVERLAPPED ov{};
    ov.hEvent = evt.get();
    DWORD chunk = static_cast<DWORD>(
        std::min<size_t>(payload.size() - total, 65536));
    DWORD written = 0;
    BOOL ok = WriteFile(pipe, payload.data() + total, chunk, &written, &ov);
    if (!ok) {
      DWORD err = GetLastError();
      if (err != ERROR_IO_PENDING) return false;
      if (!waitEventPumpingMessages(evt.get(), timeoutMs)) {
        cancelOverlappedSafely(pipe, &ov);
        return false;
      }
      if (!GetOverlappedResult(pipe, &ov, &written, FALSE)) return false;
    }
    if (written == 0) return false;
    total += written;
  }
  return true;
}

bool readPipeLineOverlapped(HANDLE pipe,
                            std::string& buffer,
                            std::string& outLine,
                            DWORD timeoutMs = 20000) {
  UniqueHandle evt(CreateEventW(nullptr, TRUE, FALSE, nullptr));
  if (!evt.valid()) return false;

  ULONGLONG deadline = GetTickCount64() + timeoutMs;
  while (true) {
    size_t nl = buffer.find('\n');
    if (nl != std::string::npos) {
      outLine = buffer.substr(0, nl);
      if (!outLine.empty() && outLine.back() == '\r') outLine.pop_back();
      buffer.erase(0, nl + 1);
      return true;
    }

    ULONGLONG now = GetTickCount64();
    if (now >= deadline) return false;
    DWORD rem = static_cast<DWORD>(deadline - now);

    ResetEvent(evt.get());
    OVERLAPPED ov{};
    ov.hEvent = evt.get();
    char chunk[16384];
    DWORD got = 0;
    BOOL ok = ReadFile(pipe, chunk, sizeof(chunk), &got, &ov);
    if (!ok) {
      DWORD err = GetLastError();
      if (err != ERROR_IO_PENDING) return false;
      if (!waitEventPumpingMessages(evt.get(), rem)) {
        cancelOverlappedSafely(pipe, &ov);
        return false;
      }
      if (!GetOverlappedResult(pipe, &ov, &got, FALSE)) return false;
    }
    if (got == 0) return false;
    buffer.append(chunk, got);
  }
}

// Fallback launcher: starts `--session-agent` into `childSessionId` using Task Scheduler COM
// with TASK_RUN_USE_SESSION_ID (no SYSTEM / SE_TCB_NAME required!).
bool launchAgentIntoChildSessionViaTaskScheduler(DWORD childSessionId,
                                                 const std::wstring& exePath,
                                                 const std::wstring& args) {
  ComPtr<ITaskService> svc;
  HRESULT hr = CoCreateInstance(CLSID_TaskScheduler, nullptr,
                                CLSCTX_INPROC_SERVER, IID_PPV_ARGS(svc.put()));
  if (FAILED(hr) || !svc) return false;

  VARIANT empty{};
  VariantInit(&empty);
  hr = svc->Connect(empty, empty, empty, empty);
  if (FAILED(hr)) return false;

  ComPtr<ITaskFolder> rootFolder;
  BSTR rootPath = SysAllocString(L"\\");
  hr = svc->GetFolder(rootPath, rootFolder.put());
  SysFreeString(rootPath);
  if (FAILED(hr) || !rootFolder) return false;

  ComPtr<ITaskDefinition> taskDef;
  hr = svc->NewTask(0, taskDef.put());
  if (FAILED(hr) || !taskDef) return false;

  ComPtr<IPrincipal> principal;
  if (SUCCEEDED(taskDef->get_Principal(principal.put())) && principal) {
    principal->put_LogonType(TASK_LOGON_INTERACTIVE_TOKEN);
    principal->put_RunLevel(TASK_RUNLEVEL_LUA);
  }

  ComPtr<ITaskSettings> settings;
  if (SUCCEEDED(taskDef->get_Settings(settings.put())) && settings) {
    settings->put_DisallowStartIfOnBatteries(VARIANT_FALSE);
    settings->put_StopIfGoingOnBatteries(VARIANT_FALSE);
    settings->put_AllowDemandStart(VARIANT_TRUE);
    settings->put_MultipleInstances(TASK_INSTANCES_PARALLEL);
  }

  ComPtr<IActionCollection> actions;
  hr = taskDef->get_Actions(actions.put());
  if (FAILED(hr) || !actions) return false;

  ComPtr<IAction> action;
  hr = actions->Create(TASK_ACTION_EXEC, action.put());
  if (FAILED(hr) || !action) return false;

  ComPtr<IExecAction> execAction;
  hr = action->QueryInterface(IID_PPV_ARGS(execAction.put()));
  if (FAILED(hr) || !execAction) return false;

  BSTR bExe = SysAllocString(exePath.c_str());
  BSTR bArgs = SysAllocString(args.c_str());
  execAction->put_Path(bExe);
  execAction->put_Arguments(bArgs);
  SysFreeString(bExe);
  SysFreeString(bArgs);

  std::wstring taskName = L"EtaCuChildAgent_" + generateRandomHex(8);
  BSTR bTaskName = SysAllocString(taskName.c_str());
  ComPtr<IRegisteredTask> registered;
  hr = rootFolder->RegisterTaskDefinition(
      bTaskName, taskDef.get(), TASK_CREATE_OR_UPDATE, empty, empty,
      TASK_LOGON_INTERACTIVE_TOKEN, empty, registered.put());

  bool launched = false;
  if (SUCCEEDED(hr) && registered) {
    ComPtr<IRunningTask> running;
    HRESULT hrRun = registered->RunEx(
        empty, TASK_RUN_USE_SESSION_ID | TASK_RUN_IGNORE_CONSTRAINTS,
        static_cast<LONG>(childSessionId), nullptr, running.put());
    launched = SUCCEEDED(hrRun);
    rootFolder->DeleteTask(bTaskName, 0);
  }
  SysFreeString(bTaskName);
  return launched;
}

// ---------------------------------------------------------------------------
// Pure Win32 OLE ActiveX Container for MsRdpClient (Zero ATL Dependency!)
// ---------------------------------------------------------------------------

class RdpEventSink final : public IDispatch {
 public:
  std::function<void()> onConnected;
  std::function<void()> onLoginComplete;
  std::function<void(long)> onDisconnected;
  std::function<void(long)> onFatalError;
  std::function<void(long)> onLogonError;

  ULONG STDMETHODCALLTYPE AddRef() override {
    return static_cast<ULONG>(InterlockedIncrement(&refCount_));
  }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = static_cast<ULONG>(InterlockedDecrement(&refCount_));
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IDispatch ||
        riid == DIID_IMsTscAxEvents) {
      *ppv = static_cast<IDispatch*>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }

  HRESULT STDMETHODCALLTYPE GetTypeInfoCount(UINT* pctinfo) override {
    if (pctinfo) *pctinfo = 0;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetTypeInfo(UINT, LCID, ITypeInfo**) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE GetIDsOfNames(REFIID,
                                          LPOLESTR*,
                                          UINT,
                                          LCID,
                                          DISPID*) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE Invoke(DISPID dispIdMember,
                                   REFIID,
                                   LCID,
                                   WORD,
                                   DISPPARAMS* pDispParams,
                                   VARIANT*,
                                   EXCEPINFO*,
                                   UINT*) override {
    auto argLong = [&]() -> long {
      if (!pDispParams || pDispParams->cArgs == 0) return 0;
      const VARIANT& v = pDispParams->rgvarg[0];
      if (v.vt == VT_I4) return v.lVal;
      if (v.vt == VT_I2) return v.iVal;
      if (v.vt == VT_UI4) return static_cast<long>(v.ulVal);
      return 0;
    };

    switch (dispIdMember) {
      case 2:  // OnConnected
        if (onConnected) onConnected();
        break;
      case 3:  // OnLoginComplete
        if (onLoginComplete) onLoginComplete();
        break;
      case 4:  // OnDisconnected(long discReason)
        if (onDisconnected) onDisconnected(argLong());
        break;
      case 10:  // OnFatalError(long errorCode)
        if (onFatalError) onFatalError(argLong());
        break;
      case 22:  // OnLogonError(long lError)
        if (onLogonError) onLogonError(argLong());
        break;
      default:
        break;
    }
    return S_OK;
  }

 private:
  LONG refCount_ = 1;
};

class RdpOleFrame final : public IOleInPlaceFrame {
 public:
  explicit RdpOleFrame(HWND hwnd) : hwnd_(hwnd) {}

  ULONG STDMETHODCALLTYPE AddRef() override {
    return static_cast<ULONG>(InterlockedIncrement(&refCount_));
  }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = static_cast<ULONG>(InterlockedDecrement(&refCount_));
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IOleWindow ||
        riid == IID_IOleInPlaceUIWindow || riid == IID_IOleInPlaceFrame) {
      *ppv = static_cast<IOleInPlaceFrame*>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }

  HRESULT STDMETHODCALLTYPE GetWindow(HWND* phwnd) override {
    if (!phwnd) return E_POINTER;
    *phwnd = hwnd_;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE ContextSensitiveHelp(BOOL) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE GetBorder(LPRECT) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE RequestBorderSpace(LPCBORDERWIDTHS) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE SetBorderSpace(LPCBORDERWIDTHS) override {
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE SetActiveObject(IOleInPlaceActiveObject*,
                                            LPCOLESTR) override {
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE InsertMenus(HMENU, LPOLEMENUGROUPWIDTHS) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE SetMenu(HMENU, HOLEMENU, HWND) override {
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE RemoveMenus(HMENU) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE SetStatusText(LPCOLESTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE EnableModeless(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE TranslateAccelerator(LPMSG, WORD) override {
    return E_NOTIMPL;
  }

 private:
  LONG refCount_ = 1;
  HWND hwnd_ = nullptr;
};

class RdpOleSite final : public IOleClientSite, public IOleInPlaceSite {
 public:
  RdpOleSite(HWND hwnd, RECT bounds)
      : hwnd_(hwnd), bounds_(bounds), frame_(new RdpOleFrame(hwnd)) {}
  ~RdpOleSite() {
    if (frame_) frame_->Release();
  }

  void setBounds(RECT bounds) { bounds_ = bounds; }

  ULONG STDMETHODCALLTYPE AddRef() override {
    return static_cast<ULONG>(InterlockedIncrement(&refCount_));
  }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = static_cast<ULONG>(InterlockedDecrement(&refCount_));
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IOleClientSite) {
      *ppv = static_cast<IOleClientSite*>(this);
      AddRef();
      return S_OK;
    }
    if (riid == IID_IOleWindow || riid == IID_IOleInPlaceSite) {
      *ppv = static_cast<IOleInPlaceSite*>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }

  // IOleClientSite
  HRESULT STDMETHODCALLTYPE SaveObject() override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE GetMoniker(DWORD, DWORD, IMoniker**) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE GetContainer(IOleContainer**) override {
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE ShowObject() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnShowWindow(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE RequestNewObjectLayout() override { return S_OK; }

  // IOleWindow / IOleInPlaceSite
  HRESULT STDMETHODCALLTYPE GetWindow(HWND* phwnd) override {
    if (!phwnd) return E_POINTER;
    *phwnd = hwnd_;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE ContextSensitiveHelp(BOOL) override {
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE CanInPlaceActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnInPlaceActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnUIActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE GetWindowContext(IOleInPlaceFrame** ppFrame,
                                             IOleInPlaceUIWindow** ppDoc,
                                             LPRECT lprcPosRect,
                                             LPRECT lprcClipRect,
                                             LPOLEINPLACEFRAMEINFO lpFrameInfo) override {
    if (ppFrame) {
      *ppFrame = frame_;
      frame_->AddRef();
    }
    if (ppDoc) *ppDoc = nullptr;
    if (lprcPosRect) *lprcPosRect = bounds_;
    if (lprcClipRect) *lprcClipRect = bounds_;
    if (lpFrameInfo) {
      lpFrameInfo->cb = sizeof(OLEINPLACEFRAMEINFO);
      lpFrameInfo->fMDIApp = FALSE;
      lpFrameInfo->hwndFrame = hwnd_;
      lpFrameInfo->haccel = nullptr;
      lpFrameInfo->cAccelEntries = 0;
    }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE Scroll(SIZE) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE OnUIDeactivate(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnInPlaceDeactivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE DiscardUndoState() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE DeactivateAndUndo() override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE OnPosRectChange(LPCRECT lprcPosRect) override {
    if (lprcPosRect) bounds_ = *lprcPosRect;
    return S_OK;
  }

 private:
  LONG refCount_ = 1;
  HWND hwnd_ = nullptr;
  RECT bounds_{};
  RdpOleFrame* frame_ = nullptr;
};

// ---------------------------------------------------------------------------
// Hosted MsRdpClient instance running strictly on a dedicated STA thread
// ---------------------------------------------------------------------------

struct RdpSecurityCheck {
  bool ok = false;
  std::string code;
  std::string error;
  std::string clsidUsed;
  bool connectToChildSession = false;
  bool redirectClipboard = true;
  bool manualClipboardSyncEnabled = false;
  int audioRedirectionMode = -1;
};

class ChildSessionRdpHost {
 public:
  ChildSessionRdpHost() = default;
  ~ChildSessionRdpHost() { destroyControl(); }

  bool createControl(int width, int height, std::string* errOut = nullptr) {
    destroyControl();
    width_ = std::max(320, width);
    height_ = std::max(240, height);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"EtaChildSessionRdpHostWnd";
    RegisterClassExW(&wc);

    // Offscreen + cloaked tool window: never steals focus, never appears on taskbar or monitor,
    // while keeping ActiveX sizing active so mstscax renders clean output frames.
    hwnd_ = CreateWindowExW(
        WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, wc.lpszClassName,
        L"ETA Child Session Host", WS_POPUP, -32000, -32000, width_, height_,
        nullptr, nullptr, wc.hInstance, nullptr);
    if (!hwnd_) {
      if (errOut) *errOut = "CreateWindowExW failed for RDP host container";
      return false;
    }

    BOOL cloak = TRUE;
    DwmSetWindowAttribute(hwnd_, DWMWA_CLOAK, &cloak, sizeof(cloak));
    ShowWindow(hwnd_, SW_SHOWNOACTIVATE);

    struct ClsidCandidate {
      CLSID clsid;
      const char* name;
    };
    const ClsidCandidate candidates[] = {
        {CLSID_MsRdpClient9NotSafeForScripting,
         "MsRdpClient9NotSafeForScripting"},
        {CLSID_MsRdpClient10NotSafeForScripting,
         "MsRdpClient10NotSafeForScripting"},
        {CLSID_MsRdpClient8NotSafeForScripting,
         "MsRdpClient8NotSafeForScripting"},
    };

    HRESULT hr = E_FAIL;
    for (const auto& c : candidates) {
      hr = CoCreateInstance(c.clsid, nullptr, CLSCTX_INPROC_SERVER,
                            IID_PPV_ARGS(oleObj_.put()));
      if (SUCCEEDED(hr) && oleObj_) {
        clsidName_ = c.name;
        break;
      }
    }
    if (FAILED(hr) || !oleObj_) {
      if (errOut) {
        char buf[128];
        std::snprintf(buf, sizeof(buf),
                      "CoCreateInstance(MsRdpClient*NotSafeForScripting) failed: 0x%08x",
                      static_cast<unsigned>(hr));
        *errOut = buf;
      }
      destroyControl();
      return false;
    }

    RECT bounds{0, 0, width_, height_};
    site_ = new RdpOleSite(hwnd_, bounds);
    hr = oleObj_->SetClientSite(site_);
    if (FAILED(hr)) {
      if (errOut) *errOut = "IOleObject::SetClientSite failed";
      destroyControl();
      return false;
    }

    OleSetContainedObject(oleObj_.get(), TRUE);
    hr = oleObj_->DoVerb(OLEIVERB_INPLACEACTIVATE, nullptr, site_, 0, hwnd_,
                         &bounds);
    if (FAILED(hr)) {
      if (errOut) *errOut = "IOleObject::DoVerb(OLEIVERB_INPLACEACTIVATE) failed";
      destroyControl();
      return false;
    }

    hr = oleObj_->QueryInterface(IID_PPV_ARGS(rdp9_.put()));
    if (FAILED(hr) || !rdp9_) {
      // Fall back to IMsTscAx base interface if needed.
      hr = oleObj_->QueryInterface(IID_PPV_ARGS(tscAx_.put()));
      if (FAILED(hr) || !tscAx_) {
        if (errOut) *errOut = "QI(IMsRdpClient9 / IMsTscAx) failed";
        destroyControl();
        return false;
      }
    } else {
      rdp9_->QueryInterface(IID_PPV_ARGS(tscAx_.put()));
    }

    oleObj_->QueryInterface(IID_PPV_ARGS(extSettings_.put()));
    if (rdp9_) {
      rdp9_->get_AdvancedSettings6(adv5_.put());
    }
    oleObj_->QueryInterface(IID_PPV_ARGS(nonScriptable3_.put()));

    // Wire IMsTscAxEvents sink via IConnectionPointContainer.
    ComPtr<IConnectionPointContainer> cpc;
    if (SUCCEEDED(oleObj_->QueryInterface(IID_PPV_ARGS(cpc.put()))) && cpc) {
      if (SUCCEEDED(cpc->FindConnectionPoint(DIID_IMsTscAxEvents,
                                             connPoint_.put())) &&
          connPoint_) {
        eventSink_ = new RdpEventSink();
        eventSink_->onConnected = [this]() { connectedEvent_ = true; };
        eventSink_->onLoginComplete = [this]() {
          connectedEvent_ = true;
          loginCompleteEvent_ = true;
        };
        eventSink_->onDisconnected = [this](long reason) {
          disconnectedEvent_ = true;
          disconnectReason_ = reason;
        };
        eventSink_->onFatalError = [this](long code) {
          fatalErrorEvent_ = true;
          fatalErrorCode_ = code;
        };
        eventSink_->onLogonError = [this](long code) {
          logonErrorCode_ = code;
        };
        connPoint_->Advise(static_cast<IDispatch*>(eventSink_), &eventCookie_);
      }
    }

    return true;
  }

  RdpSecurityCheck applyAndVerifyInvariants(const Json& requestedConfig,
                                            const std::wstring& startProgram = {},
                                            const std::wstring& workDir = {}) {
    RdpSecurityCheck res;
    res.clsidUsed = clsidName_;

    // Hard-enforce ETA invariants before touching COM properties.
    if (requestedConfig.isObject()) {
      if (requestedConfig.has("RedirectClipboard") &&
          requestedConfig.get("RedirectClipboard").asBool(false)) {
        res.code = "clipboard_sharing_violation";
        res.error =
            "RedirectClipboard must be false (host OS clipboard sharing is forbidden)";
        return res;
      }
      if (requestedConfig.has("ManualClipboardSyncEnabled") &&
          !requestedConfig.get("ManualClipboardSyncEnabled").asBool(true)) {
        res.code = "clipboard_sharing_violation";
        res.error = "ManualClipboardSyncEnabled must be true";
        return res;
      }
      if (requestedConfig.has("ConnectToChildSession") &&
          !requestedConfig.get("ConnectToChildSession").asBool(true)) {
        res.code = "child_session_unavailable";
        res.error = "ConnectToChildSession must be true";
        return res;
      }
    }

    if (!tscAx_ || !extSettings_ || !adv5_) {
      res.code = "child_session_unavailable";
      res.error = "RDP ActiveX control missing required interfaces";
      return res;
    }

    // Core child session loopback settings
    BSTR bServer = SysAllocString(L"localhost");
    tscAx_->put_Server(bServer);
    SysFreeString(bServer);

    tscAx_->put_DesktopWidth(width_);
    tscAx_->put_DesktopHeight(height_);
    if (rdp9_) {
      rdp9_->put_ColorDepth(32);
    }

    // Extended properties: ConnectToChildSession = TRUE, ManualClipboardSyncEnabled = TRUE
    auto putExtBool = [&](const wchar_t* propName, bool value) -> HRESULT {
      BSTR bName = SysAllocString(propName);
      VARIANT v{};
      VariantInit(&v);
      v.vt = VT_BOOL;
      v.boolVal = value ? VARIANT_TRUE : VARIANT_FALSE;
      HRESULT hr = extSettings_->put_Property(bName, &v);
      VariantClear(&v);
      SysFreeString(bName);
      return hr;
    };

    HRESULT hrChild = putExtBool(L"ConnectToChildSession", true);
    if (FAILED(hrChild)) {
      res.code = "child_session_unavailable";
      res.error = "IMsRdpExtendedSettings::put_Property(ConnectToChildSession) failed";
      return res;
    }

    // ManualClipboardSyncEnabled may return E_NOTIMPL on some older mstscax builds;
    // RedirectClipboard=VARIANT_FALSE below is the hard kernel-enforced barrier.
    HRESULT hrManual = putExtBool(L"ManualClipboardSyncEnabled", true);
    res.manualClipboardSyncEnabled = SUCCEEDED(hrManual);

    // Hard security barriers on IMsRdpClientAdvancedSettings5
    HRESULT hrClip = adv5_->put_RedirectClipboard(VARIANT_FALSE);
    if (FAILED(hrClip)) {
      res.code = "clipboard_sharing_violation";
      res.error = "Failed to disable RedirectClipboard on mstscax";
      return res;
    }
    adv5_->put_RedirectPrinters(VARIANT_FALSE);
    adv5_->put_RedirectDrives(VARIANT_FALSE);
    adv5_->put_RedirectSmartCards(VARIANT_FALSE);
    adv5_->put_RedirectDevices(VARIANT_FALSE);
    adv5_->put_AudioRedirectionMode(2);  // Do not play
    adv5_->put_DisplayConnectionBar(VARIANT_FALSE);
    adv5_->put_SmartSizing(VARIANT_FALSE);
    adv5_->put_GrabFocusOnConnect(VARIANT_FALSE);
    adv5_->put_EnableAutoReconnect(VARIANT_FALSE);

    if (nonScriptable3_) {
      nonScriptable3_->put_PromptForCredentials(VARIANT_FALSE);
    }

    if (!startProgram.empty()) {
      ComPtr<IMsTscSecuredSettings> sec;
      if (SUCCEEDED(tscAx_->get_SecuredSettings(sec.put())) && sec) {
        BSTR bProg = SysAllocString(startProgram.c_str());
        sec->put_StartProgram(bProg);
        SysFreeString(bProg);
        if (!workDir.empty()) {
          BSTR bDir = SysAllocString(workDir.c_str());
          sec->put_WorkDir(bDir);
          SysFreeString(bDir);
        }
        sec->put_FullScreen(VARIANT_FALSE);
      }
    }

    // Read back invariants directly from the live COM object to prove enforcement.
    VARIANT_BOOL clipReadback = VARIANT_TRUE;
    adv5_->get_RedirectClipboard(&clipReadback);
    res.redirectClipboard = (clipReadback != VARIANT_FALSE);

    unsigned int audioReadback = 0;
    adv5_->get_AudioRedirectionMode(&audioReadback);
    res.audioRedirectionMode = static_cast<int>(audioReadback);

    VARIANT childReadback{};
    VariantInit(&childReadback);
    BSTR bChildProp = SysAllocString(L"ConnectToChildSession");
    if (SUCCEEDED(extSettings_->get_Property(bChildProp, &childReadback)) &&
        childReadback.vt == VT_BOOL) {
      res.connectToChildSession = (childReadback.boolVal != VARIANT_FALSE);
    }
    VariantClear(&childReadback);
    SysFreeString(bChildProp);

    if (res.redirectClipboard) {
      res.code = "clipboard_sharing_violation";
      res.error = "COM readback reported RedirectClipboard=true";
      return res;
    }
    if (!res.connectToChildSession) {
      res.code = "child_session_unavailable";
      res.error = "COM readback reported ConnectToChildSession=false";
      return res;
    }

    res.ok = true;
    return res;
  }

  Json connectLoopback(const Json& req) {
    Json out = Json::object();
    const Json& vp = req.get("viewport");
    int w = vp.isObject() ? vp.get("width").asInt(1280) : 1280;
    int h = vp.isObject() ? vp.get("height").asInt(720) : 720;
    DWORD timeoutMs =
        static_cast<DWORD>(std::clamp(req.get("timeoutMs").asInt(25000), 3000, 90000));

    // Check WTS Child Sessions enabled first.
    BOOL enabled = FALSE;
    if (!WTSIsChildSessionsEnabled(&enabled) || !enabled) {
      std::string edition = queryWindowsEditionId();
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["edition"] = edition;
      out["error"] = isWindowsHomeEditionId(edition)
                         ? "Windows Home edition does not support WTS Child Sessions"
                         : "WTS Child Sessions are not enabled (run WTSEnableChildSessions(TRUE) as Administrator)";
      return out;
    }

    std::string createErr;
    if (!createControl(w, h, &createErr)) {
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["error"] = createErr;
      return out;
    }

    // Prepare user-only Named Pipe for `--session-agent` running inside the Child Session.
    pipeName_ = L"\\\\.\\pipe\\eta_cu_cs_" + generateRandomHex(12);
    agentPipe_ = createUserOnlyNamedPipe(pipeName_);
    if (!agentPipe_.valid()) {
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["error"] = "Failed to create current-user named pipe for session agent";
      destroyControl();
      return out;
    }

    std::wstring selfExe = getSelfExecutablePath();
    std::wstring agentArgs = L"--session-agent --pipe \"" + pipeName_ + L"\"";
    std::wstring startProgram = L"\"" + selfExe + L"\" " + agentArgs;

    RdpSecurityCheck sec =
        applyAndVerifyInvariants(req.get("rdpConfig"), startProgram, getDirName(selfExe));
    if (!sec.ok) {
      out["ok"] = false;
      out["code"] = sec.code;
      out["error"] = sec.error;
      destroyControl();
      return out;
    }

    connectedEvent_ = false;
    loginCompleteEvent_ = false;
    disconnectedEvent_ = false;
    fatalErrorEvent_ = false;
    disconnectReason_ = 0;
    fatalErrorCode_ = 0;
    logonErrorCode_ = 0;

    HRESULT hr = tscAx_->Connect();
    if (FAILED(hr)) {
      char buf[128];
      std::snprintf(buf, sizeof(buf), "IMsTscAx::Connect() failed: 0x%08x",
                    static_cast<unsigned>(hr));
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["error"] = buf;
      destroyControl();
      return out;
    }

    // Pump STA messages while waiting for OnLoginComplete (or failure/timeout).
    ULONGLONG deadline = GetTickCount64() + timeoutMs;
    while (!loginCompleteEvent_ && !disconnectedEvent_ && !fatalErrorEvent_ &&
           GetTickCount64() < deadline) {
      MSG msg{};
      while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }
      if (!loginCompleteEvent_ && !disconnectedEvent_ && !fatalErrorEvent_) {
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 25, QS_ALLINPUT);
      }
    }

    if (!loginCompleteEvent_) {
      char buf[256];
      if (fatalErrorEvent_) {
        std::snprintf(buf, sizeof(buf),
                      "Child Session RDP fatal error (code=%ld)",
                      fatalErrorCode_);
      } else if (disconnectedEvent_) {
        std::snprintf(buf, sizeof(buf),
                      "Child Session RDP disconnected before login complete (reason=%ld, logonError=%ld)",
                      disconnectReason_, logonErrorCode_);
      } else {
        std::snprintf(buf, sizeof(buf),
                      "Timed out waiting for Child Session RDP OnLoginComplete (%lums)",
                      static_cast<unsigned long>(timeoutMs));
      }
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["disconnectReason"] = static_cast<int>(disconnectReason_);
      out["error"] = buf;
      destroyControl();
      return out;
    }

    ULONG sid = static_cast<ULONG>(-1);
    if (!WTSGetChildSessionId(&sid) || sid == static_cast<ULONG>(-1)) {
      out["ok"] = false;
      out["code"] = "child_session_unavailable";
      out["error"] = "Connected RDP loopback but WTSGetChildSessionId failed";
      destroyControl();
      return out;
    }
    childSessionId_ = sid;

    // Wait briefly for StartProgram `--session-agent` to connect to the named pipe.
    agentConnected_ = waitForPipeClient(agentPipe_.get(), 3500);
    if (!agentConnected_) {
      // Fallback: launch `--session-agent` into childSessionId via Task Scheduler COM
      // (`TASK_RUN_USE_SESSION_ID`), handling policies where RDP StartProgram is restricted.
      if (launchAgentIntoChildSessionViaTaskScheduler(childSessionId_, selfExe,
                                                      agentArgs)) {
        agentConnected_ = waitForPipeClient(agentPipe_.get(), 6000);
      }
    }

    std::string captureBackend = "rdp_window";
    if (agentConnected_) {
      Json pingReq = Json::object();
      pingReq["op"] = "ping";
      Json pingResp = callAgent(pingReq, 5000);
      if (pingResp.get("ok").asBool(false)) {
        captureBackend = pingResp.get("captureMethod").asString();
        if (pingResp.get("viewport").isObject()) {
          int sw = pingResp.get("viewport").get("width").asInt(width_);
          int sh = pingResp.get("viewport").get("height").asInt(height_);
          if (sw > 0 && sh > 0) {
            width_ = sw;
            height_ = sh;
          }
        }
      }
    }

    out["ok"] = true;
    out["childSessionId"] = static_cast<uint32_t>(childSessionId_);
    out["agentConnected"] = agentConnected_;
    out["captureBackend"] = captureBackend;
    out["clsid"] = sec.clsidUsed;
    Json vpOut = Json::object();
    vpOut["width"] = width_;
    vpOut["height"] = height_;
    vpOut["scaleFactor"] = 1;
    out["viewport"] = std::move(vpOut);
    return out;
  }

  Json callAgent(const Json& req, DWORD timeoutMs = 20000) {
    Json err = Json::object();
    if (!agentConnected_ || !agentPipe_.valid()) {
      err["ok"] = false;
      err["code"] = "child_session_unavailable";
      err["error"] = "In-session agent is not connected";
      return err;
    }
    if (!writePipeLineOverlapped(agentPipe_.get(), req.dump(), timeoutMs)) {
      agentConnected_ = false;
      err["ok"] = false;
      err["code"] = "child_session_closed";
      err["error"] = "Failed writing command to child-session agent pipe";
      return err;
    }
    std::string line;
    if (!readPipeLineOverlapped(agentPipe_.get(), agentReadBuf_, line,
                                timeoutMs)) {
      agentConnected_ = false;
      err["ok"] = false;
      err["code"] = "child_session_closed";
      err["error"] = "Timed out or disconnected reading from child-session agent";
      return err;
    }
    Json parsed;
    std::string parseErr;
    if (!Json::parse(line, parsed, &parseErr)) {
      err["ok"] = false;
      err["error"] = "Invalid JSON from session agent: " + parseErr;
      return err;
    }
    return parsed;
  }

  Json handleCommand(const Json& req) {
    const std::string op = req.get("op").asString();
    if (op == "ping") {
      Json out = Json::object();
      out["ok"] = true;
      out["connected"] = loginCompleteEvent_;
      out["childSessionId"] = static_cast<uint32_t>(childSessionId_);
      out["agentConnected"] = agentConnected_;
      return out;
    }
    if (op == "connect") {
      return connectLoopback(req);
    }
    if (op == "capture") {
      if (agentConnected_) {
        Json resp = callAgent(req, 15000);
        if (resp.get("ok").asBool(false)) return resp;
      }
      // Fallback: capture the offscreen MsRdpClient container window directly.
      CapturedFrame frame;
      std::string err;
      if (hwnd_ && captureWindowToPng(hwnd_, frame, &err)) {
        Json resp = Json::object();
        resp["ok"] = true;
        resp["mimeType"] = "image/png";
        resp["pngBase64"] = base64Encode(frame.png.data(), frame.png.size());
        resp["captureMethod"] = frame.method;
        Json vp = Json::object();
        vp["width"] = frame.width;
        vp["height"] = frame.height;
        vp["scaleFactor"] = 1;
        resp["viewport"] = std::move(vp);
        return resp;
      }
      Json fail = Json::object();
      fail["ok"] = false;
      fail["error"] = err.empty() ? "No active capture path" : err;
      return fail;
    }
    if (op == "launch" || op == "input" || op == "clipboard_read" ||
        op == "clipboard_write" || op == "find_dialog" ||
        op == "complete_dialog" || op == "terminate" || op == "detach") {
      return callAgent(req, 20000);
    }
    if (op == "close") {
      bool disconnect = req.get("disconnect").asBool(true);
      if (agentConnected_) {
        Json sub = Json::object();
        sub["op"] = disconnect ? "shutdown" : "detach";
        callAgent(sub, 3000);
      }
      if (disconnect) {
        destroyControl();
      }
      Json out = Json::object();
      out["ok"] = true;
      out["ended"] = false;
      return out;
    }

    Json err = Json::object();
    err["ok"] = false;
    err["error"] = "Unknown host op: " + op;
    return err;
  }

  void destroyControl() {
    agentConnected_ = false;
    agentReadBuf_.clear();
    if (agentPipe_.valid()) {
      DisconnectNamedPipe(agentPipe_.get());
      agentPipe_.reset();
    }

    if (tscAx_ && (connectedEvent_ || loginCompleteEvent_)) {
      tscAx_->Disconnect();
    }
    if (connPoint_ && eventCookie_ != 0) {
      connPoint_->Unadvise(eventCookie_);
      eventCookie_ = 0;
    }
    connPoint_.reset();
    if (eventSink_) {
      eventSink_->Release();
      eventSink_ = nullptr;
    }

    nonScriptable3_.reset();
    adv5_.reset();
    extSettings_.reset();
    tscAx_.reset();
    rdp9_.reset();
    if (oleObj_) {
      oleObj_->Close(OLECLOSE_NOSAVE);
      oleObj_->SetClientSite(nullptr);
      oleObj_.reset();
    }
    if (site_) {
      site_->Release();
      site_ = nullptr;
    }
    if (hwnd_) {
      DestroyWindow(hwnd_);
      hwnd_ = nullptr;
    }
    connectedEvent_ = false;
    loginCompleteEvent_ = false;
    disconnectedEvent_ = false;
    fatalErrorEvent_ = false;
    childSessionId_ = 0;
  }

 private:
  HWND hwnd_ = nullptr;
  int width_ = 1280;
  int height_ = 720;
  std::string clsidName_;
  RdpOleSite* site_ = nullptr;
  RdpEventSink* eventSink_ = nullptr;
  ComPtr<IOleObject> oleObj_;
  ComPtr<IMsRdpClient9> rdp9_;
  ComPtr<IMsTscAx> tscAx_;
  ComPtr<IMsRdpExtendedSettings> extSettings_;
  ComPtr<IMsRdpClientAdvancedSettings5> adv5_;
  ComPtr<IMsRdpClientNonScriptable3> nonScriptable3_;
  ComPtr<IConnectionPoint> connPoint_;
  DWORD eventCookie_ = 0;

  bool connectedEvent_ = false;
  bool loginCompleteEvent_ = false;
  bool disconnectedEvent_ = false;
  bool fatalErrorEvent_ = false;
  long disconnectReason_ = 0;
  long fatalErrorCode_ = 0;
  long logonErrorCode_ = 0;

  ULONG childSessionId_ = 0;
  std::wstring pipeName_;
  UniqueHandle agentPipe_;
  bool agentConnected_ = false;
  std::string agentReadBuf_;
};

}  // namespace

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

Json probeChildSessionCapabilities() {
  Json out = Json::object();
  out["ok"] = true;

  std::string edition = queryWindowsEditionId();
  bool isHome = isWindowsHomeEditionId(edition);
  bool elevated = isProcessElevated();
  std::string termService = queryServiceStateString(L"TermService");

  BOOL wtsEnabled = FALSE;
  BOOL wtsOk = WTSIsChildSessionsEnabled(&wtsEnabled);
  DWORD wtsErr = wtsOk ? 0 : GetLastError();

  ULONG activeSid = static_cast<ULONG>(-1);
  BOOL hasActiveSid = WTSGetChildSessionId(&activeSid) &&
                      activeSid != static_cast<ULONG>(-1);

  // Verify mstscax.dll ActiveX COM activation works on this machine.
  HRESULT hrOle = OleInitialize(nullptr);
  bool rdpControlAvailable = false;
  std::string clsidName;
  std::string rdpErr;
  {
    ChildSessionRdpHost host;
    if (host.createControl(640, 480, &rdpErr)) {
      RdpSecurityCheck sec = host.applyAndVerifyInvariants(Json::object());
      rdpControlAvailable = sec.ok;
      clsidName = sec.clsidUsed;
      if (!sec.ok) rdpErr = sec.error;
    }
  }
  if (SUCCEEDED(hrOle)) OleUninitialize();

  out["edition"] = edition;
  out["isHomeEdition"] = isHome;
  out["elevated"] = elevated;
  out["termService"] = termService;
  out["childSessionsEnabled"] = (wtsOk && wtsEnabled != FALSE);
  out["wtsProbeError"] = static_cast<uint32_t>(wtsErr);
  out["activeChildSessionId"] =
      hasActiveSid ? Json(static_cast<uint32_t>(activeSid)) : Json(nullptr);
  out["rdpControlAvailable"] = rdpControlAvailable;
  out["rdpClsid"] = clsidName;
  if (!rdpErr.empty()) out["rdpError"] = rdpErr;

  bool ready = !isHome && (wtsOk && wtsEnabled != FALSE) && rdpControlAvailable;
  out["ready"] = ready;
  return out;
}

Json enableChildSessionsApi() {
  Json out = Json::object();
  std::string edition = queryWindowsEditionId();
  if (isWindowsHomeEditionId(edition)) {
    out["ok"] = false;
    out["code"] = "unsupported_edition";
    out["edition"] = edition;
    out["error"] = "Windows Home edition does not support WTS Child Sessions";
    return out;
  }

  BOOL enabled = FALSE;
  if (WTSIsChildSessionsEnabled(&enabled) && enabled) {
    out["ok"] = true;
    out["alreadyEnabled"] = true;
    out["edition"] = edition;
    return out;
  }

  if (WTSEnableChildSessions(TRUE)) {
    out["ok"] = true;
    out["alreadyEnabled"] = false;
    out["edition"] = edition;
    return out;
  }

  DWORD err = GetLastError();
  out["ok"] = false;
  out["win32Error"] = static_cast<uint32_t>(err);
  out["edition"] = edition;
  if (err == ERROR_ACCESS_DENIED) {
    out["code"] = "elevation_required";
    out["error"] =
        "WTSEnableChildSessions(TRUE) requires Administrator privileges (ERROR_ACCESS_DENIED)";
  } else {
    out["code"] = "child_session_unavailable";
    out["error"] = "WTSEnableChildSessions(TRUE) failed";
  }
  return out;
}

Json runSelfTest() {
  Json out = Json::object();
  HRESULT hrOle = OleInitialize(nullptr);

  // 1. Live MsRdpClient9 ActiveX creation + security invariant readback + rejection tests
  bool comOk = false;
  bool rejectedClipboardRedirect = false;
  bool rejectedManualSyncOff = false;
  std::string clsidUsed;
  std::string comErr;
  {
    ChildSessionRdpHost host;
    if (host.createControl(640, 480, &comErr)) {
      RdpSecurityCheck valid = host.applyAndVerifyInvariants(Json::object());
      comOk = valid.ok && valid.connectToChildSession &&
              !valid.redirectClipboard && valid.audioRedirectionMode == 2;
      clsidUsed = valid.clsidUsed;
      if (!valid.ok) comErr = valid.error;

      Json badClip = Json::object();
      badClip["RedirectClipboard"] = true;
      RdpSecurityCheck r1 = host.applyAndVerifyInvariants(badClip);
      rejectedClipboardRedirect =
          (!r1.ok && r1.code == "clipboard_sharing_violation");

      Json badManual = Json::object();
      badManual["ManualClipboardSyncEnabled"] = false;
      RdpSecurityCheck r2 = host.applyAndVerifyInvariants(badManual);
      rejectedManualSyncOff =
          (!r2.ok && r2.code == "clipboard_sharing_violation");
    }
  }

  // 2. WIC PNG encoding check (32x32 colorful gradient)
  bool wicOk = false;
  size_t pngBytes = 0;
  std::string wicErr;
  {
    constexpr int kW = 32;
    constexpr int kH = 32;
    std::vector<uint8_t> bgra(kW * kH * 4);
    for (int y = 0; y < kH; ++y) {
      for (int x = 0; x < kW; ++x) {
        size_t idx = (static_cast<size_t>(y) * kW + x) * 4;
        bgra[idx + 0] = static_cast<uint8_t>(x * 8);
        bgra[idx + 1] = static_cast<uint8_t>(y * 8);
        bgra[idx + 2] = static_cast<uint8_t>((x + y) * 4);
        bgra[idx + 3] = 255;
      }
    }
    std::vector<uint8_t> png;
    if (encodeBgraToPng(bgra.data(), kW, kH, kW * 4, png, &wicErr) &&
        png.size() > 8 && png[0] == 0x89 && png[1] == 0x50 && png[2] == 0x4E &&
        png[3] == 0x47) {
      wicOk = true;
      pngBytes = png.size();
    }
  }

  // 3. Live Named Pipe + `--session-agent` subprocess round-trip (`ping` -> `shutdown`)
  bool pipeIpcOk = false;
  std::string agentCaptureMethod;
  {
    std::wstring pipeName = L"\\\\.\\pipe\\eta_cu_selftest_" + generateRandomHex(8);
    UniqueHandle pipe = createUserOnlyNamedPipe(pipeName);
    if (pipe.valid()) {
      std::wstring selfExe = getSelfExecutablePath();
      std::wstring cmd =
          L"\"" + selfExe + L"\" --session-agent --pipe \"" + pipeName + L"\"";
      std::vector<wchar_t> cmdBuf(cmd.begin(), cmd.end());
      cmdBuf.push_back(L'\0');

      STARTUPINFOW si{};
      si.cb = sizeof(si);
      PROCESS_INFORMATION pi{};
      if (CreateProcessW(nullptr, cmdBuf.data(), nullptr, nullptr, FALSE,
                         CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        CloseHandle(pi.hThread);
        if (waitForPipeClient(pipe.get(), 5000)) {
          std::string buf;
          std::string replyLine;
          Json ping = Json::object();
          ping["op"] = "ping";
          if (writePipeLineOverlapped(pipe.get(), ping.dump(), 5000) &&
              readPipeLineOverlapped(pipe.get(), buf, replyLine, 5000)) {
            Json parsed;
            if (Json::parse(replyLine, parsed) &&
                parsed.get("ok").asBool(false)) {
              pipeIpcOk = true;
              agentCaptureMethod = parsed.get("captureMethod").asString();
            }
          }
          Json bye = Json::object();
          bye["op"] = "shutdown";
          writePipeLineOverlapped(pipe.get(), bye.dump(), 2000);
          std::string byeLine;
          readPipeLineOverlapped(pipe.get(), buf, byeLine, 2000);
        }
        WaitForSingleObject(pi.hProcess, 3000);
        CloseHandle(pi.hProcess);
      }
    }
  }

  if (SUCCEEDED(hrOle)) OleUninitialize();

  bool allOk = comOk && rejectedClipboardRedirect && rejectedManualSyncOff &&
               wicOk && pipeIpcOk;
  out["ok"] = allOk;
  out["rdpActiveXOk"] = comOk;
  out["rdpClsid"] = clsidUsed;
  if (!comErr.empty()) out["rdpError"] = comErr;
  out["rejectedClipboardRedirect"] = rejectedClipboardRedirect;
  out["rejectedManualSyncOff"] = rejectedManualSyncOff;
  out["wicPngOk"] = wicOk;
  out["wicPngBytes"] = static_cast<uint64_t>(pngBytes);
  if (!wicErr.empty()) out["wicError"] = wicErr;
  out["namedPipeAgentIpcOk"] = pipeIpcOk;
  out["agentCaptureMethod"] = agentCaptureMethod;
  return out;
}

int runHostLoop() {
  // Run the OLE ActiveX host strictly on a dedicated STA thread with a live Win32 message pump.
  struct Task {
    Json request;
    Json response;
    std::mutex mtx;
    std::condition_variable cv;
    bool done = false;
  };

  std::mutex queueMtx;
  std::queue<Task*> queue;
  std::atomic<DWORD> staThreadId{0};
  std::atomic<bool> staReady{false};
  std::mutex readyMtx;
  std::condition_variable readyCv;

  std::thread staThread([&]() {
    HRESULT hrOle = OleInitialize(nullptr);
    MSG initMsg{};
    PeekMessageW(&initMsg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

    staThreadId.store(GetCurrentThreadId());
    {
      std::lock_guard<std::mutex> lk(readyMtx);
      staReady.store(true);
    }
    readyCv.notify_one();

    ChildSessionRdpHost host;

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
      if (msg.message == WM_ETA_RUN_TASK) {
        while (true) {
          Task* task = nullptr;
          {
            std::lock_guard<std::mutex> lk(queueMtx);
            if (queue.empty()) break;
            task = queue.front();
            queue.pop();
          }
          task->response = host.handleCommand(task->request);
          {
            std::lock_guard<std::mutex> lk(task->mtx);
            task->done = true;
          }
          task->cv.notify_one();
        }
        continue;
      }
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }

    host.destroyControl();
    if (SUCCEEDED(hrOle)) OleUninitialize();
  });

  {
    std::unique_lock<std::mutex> lk(readyMtx);
    readyCv.wait(lk, [&]() { return staReady.load(); });
  }

  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.empty()) continue;

    Json req;
    std::string parseErr;
    if (!Json::parse(line, req, &parseErr) || !req.isObject()) {
      Json err = Json::object();
      err["ok"] = false;
      err["error"] = "Invalid JSON: " + parseErr;
      std::cout << err.dump() << "\n";
      continue;
    }

    bool isExit = (req.get("op").asString() == "exit");
    if (isExit) {
      Json closeReq = Json::object();
      closeReq["op"] = "close";
      closeReq["disconnect"] = req.get("disconnect").asBool(true);
      Task task;
      task.request = std::move(closeReq);
      {
        std::lock_guard<std::mutex> lk(queueMtx);
        queue.push(&task);
      }
      PostThreadMessageW(staThreadId.load(), WM_ETA_RUN_TASK, 0, 0);
      {
        std::unique_lock<std::mutex> lk(task.mtx);
        task.cv.wait(lk, [&]() { return task.done; });
      }
      std::cout << task.response.dump() << "\n";
      break;
    }

    Task task;
    task.request = std::move(req);
    {
      std::lock_guard<std::mutex> lk(queueMtx);
      queue.push(&task);
    }
    PostThreadMessageW(staThreadId.load(), WM_ETA_RUN_TASK, 0, 0);
    {
      std::unique_lock<std::mutex> lk(task.mtx);
      task.cv.wait(lk, [&]() { return task.done; });
    }
    std::cout << task.response.dump() << "\n";
  }

  PostThreadMessageW(staThreadId.load(), WM_QUIT, 0, 0);
  if (staThread.joinable()) staThread.join();
  return 0;
}

}  // namespace eta_cs
