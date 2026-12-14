/**
 * The PowerShell worker a hidden-desktop session runs in.
 *
 * One long-lived `powershell.exe` per realm holds the Win32 handles (the created desktop, the
 * target's window) and the UI Automation objects, so a realm does not pay for a fresh process
 * on every observation. It speaks one JSON object per line on stdin and answers one JSON object
 * per line on stdout.
 *
 * What it does, and deliberately does not do:
 * - `CreateDesktopW` + `STARTUPINFO.lpDesktop`, never `SwitchDesktop` during background work:
 *   the desktop is never made the input desktop, so nothing appears on the user's screen and focus
 *   never moves.
 * - Per-Monitor DPI Awareness V2 (`SetProcessDpiAwarenessContext(-4)`) so HiDPI displays do not
 *   blur captures or skew click coordinates.
 * - Multi-window compositing in `capture`: renders the main window via `PrintWindow` and composites
 *   visible menus, dropdowns, popups, and modal `#32770` dialogs on the isolated desktop in Z-order.
 * - Deepest child-window and popup hit-testing (`ChildWindowFromPointEx`) for mouse move, click,
 *   drag, and horizontal/vertical wheel scrolling — never global `SendInput`.
 * - Zero OS clipboard contamination: `Ctrl+C`/`Ctrl+V` are answered from the realm's own
 *   `VirtualClipboard` plus zero-clipboard `read_text` (UIA `TextPattern`/`ValuePattern` / `WM_GETTEXT`).
 */
export const HIDDEN_DESKTOP_WORKER_SCRIPT = String.raw`
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

# stdin/stdout are redirected pipes, so the console codepage (an OEM one) would mangle any
# non-ASCII text in requests and replies. Both ends are UTF-8, so read and write explicitly.
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$stdout.AutoFlush = $true

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class EtaDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    public static void EnableDpiAwareness() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (HANDLE)-4
            SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch { }
    }

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr sa);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr OpenDesktopW(string name, int flags, bool inherit, uint access);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenInputDesktop(int flags, bool inherit, uint access);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SwitchDesktop(IntPtr desktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr desktop);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool CreateProcessW(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool EnumDesktopWindows(IntPtr desktop, EnumProc cb, IntPtr lparam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool ScreenToClient(IntPtr hwnd, ref POINT pt);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr ChildWindowFromPointEx(IntPtr parent, POINT pt, uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool ShowWindow(IntPtr hwnd, int nCmdShow);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string cls, string title);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool PostMessageW(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageW(IntPtr hwnd, uint msg, IntPtr wparam, string lparam);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageW(IntPtr hwnd, uint msg, IntPtr wparam, StringBuilder lparam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SendMessageW(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr GetDlgItem(IntPtr dialog, int id);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lparam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder name, int max);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern short VkKeyScanW(char ch);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder info, int length, out int needed);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

    [DllImport("kernel32.dll")]
    public static extern bool TerminateProcess(IntPtr process, uint code);

    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr handle);

    public static string InputDesktopName() {
        IntPtr desk = OpenInputDesktop(0, false, 0x0100);
        if (desk == IntPtr.Zero) { return ""; }
        try {
            var name = new StringBuilder(256);
            int needed;
            if (!GetUserObjectInformationW(desk, 2, name, name.Capacity * 2, out needed)) { return ""; }
            return name.ToString();
        } finally {
            CloseDesktop(desk);
        }
    }

    public static bool IsIgnoredHelperWindow(IntPtr hwnd, int overlayPid) {
        if (!IsWindowVisible(hwnd)) return true;
        if (overlayPid > 0) {
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if ((int)pid == overlayPid) return true;
        }
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return true;
        if ((r.Right - r.Left) < 4 || (r.Bottom - r.Top) < 4) return true;
        var cls = new StringBuilder(128);
        GetClassNameW(hwnd, cls, cls.Capacity);
        string clsName = cls.ToString();
        if (clsName == "IME" || clsName == "MSCTFIME UI" || clsName == "Progman" || clsName == "WorkerW" || clsName == "Shell_TrayWnd") {
            return true;
        }
        var title = new StringBuilder(256);
        GetWindowTextW(hwnd, title, title.Capacity);
        string text = title.ToString();
        if (text.StartsWith("__wg", StringComparison.Ordinal)) return true;
        if (text.IndexOf("Dummy", StringComparison.OrdinalIgnoreCase) >= 0) return true;
        return false;
    }

    /// Returns visible windows on the isolated desktop in top-to-bottom Z-order.
    public static IntPtr[] ListVisibleDesktopWindows(IntPtr desktop, int overlayPid) {
        var list = new List<IntPtr>();
        if (desktop == IntPtr.Zero) return list.ToArray();
        EnumDesktopWindows(desktop, delegate(IntPtr hwnd, IntPtr lparam) {
            if (!IsIgnoredHelperWindow(hwnd, overlayPid)) {
                list.Add(hwnd);
            }
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }

    public static bool PrintWindowSmart(IntPtr hwnd, IntPtr hdc) {
        // PW_RENDERFULLCONTENT (2) handles DWM/DirectComposition windows; fall back to flag 0
        // (classic WM_PRINT) if flag 2 fails.
        if (PrintWindow(hwnd, hdc, 2)) return true;
        return PrintWindow(hwnd, hdc, 0);
    }

    public static string ReadWindowText(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return "";
        int len = (int)SendMessageW(hwnd, 0x000E, IntPtr.Zero, IntPtr.Zero);     // WM_GETTEXTLENGTH
        if (len <= 0) return "";
        if (len > 65536) len = 65536;
        var sb = new StringBuilder(len + 1);
        SendMessageW(hwnd, 0x000D, (IntPtr)(len + 1), sb);                       // WM_GETTEXT
        return sb.ToString();
    }

    public static bool IsCommonFileDialog(IntPtr hwnd) {
        if (GetDlgItem(hwnd, 1148) != IntPtr.Zero) return true;
        if (GetDlgItem(hwnd, 1152) != IntPtr.Zero) return true;
        if (GetDlgItem(hwnd, 1) != IntPtr.Zero && FindWindowExW(hwnd, IntPtr.Zero, "ComboBoxEx32", null) != IntPtr.Zero) return true;
        if (GetDlgItem(hwnd, 1) != IntPtr.Zero && FindWindowExW(hwnd, IntPtr.Zero, "DUIViewWndClassName", null) != IntPtr.Zero) return true;
        return false;
    }

    public static IntPtr FindFileDialog(IntPtr desktop, int rootPid) {
        IntPtr owned = IntPtr.Zero;
        IntPtr anyDialog = IntPtr.Zero;
        EnumDesktopWindows(desktop, delegate(IntPtr hwnd, IntPtr lparam) {
            if (!IsWindowVisible(hwnd)) return true;
            var cls = new StringBuilder(64);
            GetClassNameW(hwnd, cls, cls.Capacity);
            if (!string.Equals(cls.ToString(), "#32770", StringComparison.Ordinal)) return true;
            var title = new StringBuilder(512);
            GetWindowTextW(hwnd, title, title.Capacity);
            if (title.Length == 0) return true;
            if (!IsCommonFileDialog(hwnd)) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (rootPid != 0 && (int)pid == rootPid) {
                owned = hwnd;
                return false;
            }
            if (anyDialog == IntPtr.Zero) {
                anyDialog = hwnd;
            }
            return true;
        }, IntPtr.Zero);
        return owned != IntPtr.Zero ? owned : anyDialog;
    }

    public static IntPtr FindDialogEdit(IntPtr dialog, int editControlId) {
        IntPtr direct = editControlId > 0 ? GetDlgItem(dialog, editControlId) : IntPtr.Zero;
        if (direct != IntPtr.Zero) {
            var cls = new StringBuilder(64);
            GetClassNameW(direct, cls, cls.Capacity);
            string clsName = cls.ToString();
            if (string.Equals(clsName, "Edit", StringComparison.OrdinalIgnoreCase)) return direct;
            // Modern Common Item Dialog nests Edit inside ComboBoxEx32 -> ComboBox -> Edit.
            IntPtr combo = FindWindowExW(direct, IntPtr.Zero, "ComboBox", null);
            IntPtr edit = combo != IntPtr.Zero
                ? FindWindowExW(combo, IntPtr.Zero, "Edit", null)
                : FindWindowExW(direct, IntPtr.Zero, "Edit", null);
            if (edit != IntPtr.Zero) return edit;
        }
        IntPtr fallback = IntPtr.Zero;
        EnumChildWindows(dialog, delegate(IntPtr child, IntPtr lparam) {
            var cls = new StringBuilder(64);
            GetClassNameW(child, cls, cls.Capacity);
            if (string.Equals(cls.ToString(), "Edit", StringComparison.OrdinalIgnoreCase)) {
                fallback = child;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return fallback;
    }

    public static bool CompleteFileDialog(IntPtr dialog, string valueText, int editControlId, int confirmControlId) {
        if (dialog == IntPtr.Zero || !IsWindow(dialog)) return false;
        IntPtr edit = FindDialogEdit(dialog, editControlId);
        if (edit == IntPtr.Zero) return false;
        SendMessageW(edit, 0x000C, IntPtr.Zero, valueText);                      // WM_SETTEXT
        IntPtr btn = GetDlgItem(dialog, confirmControlId > 0 ? confirmControlId : 1);
        if (btn != IntPtr.Zero) {
            PostMessageW(btn, 0x00F5, IntPtr.Zero, IntPtr.Zero);                 // BM_CLICK
            return true;
        }
        return PostMessageW(dialog, 0x0111, (IntPtr)(confirmControlId > 0 ? confirmControlId : 1), IntPtr.Zero); // WM_COMMAND
    }

    public static bool ConfirmOverwriteIfAny(IntPtr desktop, IntPtr parentDialog, int rootPid) {
        IntPtr prompt = IntPtr.Zero;
        EnumDesktopWindows(desktop, delegate(IntPtr hwnd, IntPtr lparam) {
            if (hwnd == parentDialog || !IsWindowVisible(hwnd)) return true;
            var cls = new StringBuilder(64);
            GetClassNameW(hwnd, cls, cls.Capacity);
            if (!string.Equals(cls.ToString(), "#32770", StringComparison.Ordinal)) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (rootPid != 0 && (int)pid != rootPid && GetDlgItem(hwnd, 6) == IntPtr.Zero) return true;
            prompt = hwnd;
            return false;
        }, IntPtr.Zero);
        if (prompt == IntPtr.Zero) return false;
        IntPtr yes = GetDlgItem(prompt, 6);                                      // IDYES = 6
        if (yes != IntPtr.Zero) {
            PostMessageW(yes, 0x00F5, IntPtr.Zero, IntPtr.Zero);
            return true;
        }
        return PostMessageW(prompt, 0x0111, (IntPtr)6, IntPtr.Zero);
    }

    public static IntPtr LargestWindow(IntPtr desktop, int preferredPid, int overlayPid) {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        IntPtr bestOwned = IntPtr.Zero;
        long bestOwnedArea = 0;
        EnumDesktopWindows(desktop, delegate(IntPtr hwnd, IntPtr lparam) {
            if (IsIgnoredHelperWindow(hwnd, overlayPid)) return true;
            RECT r;
            if (!GetWindowRect(hwnd, out r)) return true;
            long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
            if (area < 2500) return true;
            var title = new StringBuilder(512);
            GetWindowTextW(hwnd, title, 512);
            if (title.Length == 0) return true;
            if (area > bestArea) { bestArea = area; best = hwnd; }
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (preferredPid != 0 && (int)pid == preferredPid && area > bestOwnedArea) {
                bestOwnedArea = area;
                bestOwned = hwnd;
            }
            return true;
        }, IntPtr.Zero);
        return bestOwned != IntPtr.Zero ? bestOwned : best;
    }

    public static string Describe(IntPtr hwnd) {
        var cls = new StringBuilder(256);
        GetClassNameW(hwnd, cls, 256);
        var title = new StringBuilder(512);
        GetWindowTextW(hwnd, title, 512);
        return cls.ToString() + "\u0001" + title.ToString();
    }

    public static bool FitToViewport(IntPtr hwnd, int width, int height) {
        if (width < 200 || height < 200) return false;
        ShowWindow(hwnd, 9); // SW_RESTORE
        // SWP_NOZORDER (0x0004) | SWP_NOACTIVATE (0x0010)
        return SetWindowPos(hwnd, IntPtr.Zero, 0, 0, width, height, 0x0014);
    }

    /// Returns true if candidate is a popup/menu/dialog/owned sub-window related to mainHwnd
    /// (excluding unrelated sibling top-level apps sitting on the same desktop).
    public static bool IsRelatedOverlayWindow(IntPtr candidate, IntPtr mainHwnd, int appPid) {
        if (candidate == mainHwnd) return false;
        IntPtr owner = GetWindow(candidate, 4); // GW_OWNER = 4
        if (owner == mainHwnd) return true;
        var cls = new StringBuilder(64);
        GetClassNameW(candidate, cls, cls.Capacity);
        string clsName = cls.ToString();
        if (clsName == "#32768" || clsName == "ComboLBox" || clsName == "tooltips_class32" || clsName == "#32770") {
            return true;
        }
        uint pid;
        GetWindowThreadProcessId(candidate, out pid);
        if (appPid > 0 && (int)pid == appPid) return true;
        if (owner != IntPtr.Zero) {
            uint ownerPid;
            GetWindowThreadProcessId(owner, out ownerPid);
            if (appPid > 0 && (int)ownerPid == appPid) return true;
        }
        return false;
    }

    /// Returns visible popup/menu/dialog/owned windows strictly ABOVE mainHwnd in Z-order
    /// (ordered top-to-bottom; iterate in reverse when compositing onto mainHwnd).
    public static IntPtr[] ListWindowsAboveMain(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid) {
        IntPtr[] all = ListVisibleDesktopWindows(desktop, overlayPid);
        var above = new List<IntPtr>();
        for (int i = 0; i < all.Length; i++) {
            if (all[i] == mainHwnd) break;
            if (IsRelatedOverlayWindow(all[i], mainHwnd, appPid)) {
                above.Add(all[i]);
            }
        }
        return above.ToArray();
    }

    /// Resolves the deepest visible child or floating popup window at (winX, winY) relative to mainHwnd.
    public static IntPtr ResolveTargetAtPoint(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid, int winX, int winY, out POINT clientPt, out POINT screenPt) {
        RECT mainRect;
        if (!GetWindowRect(mainHwnd, out mainRect)) {
            screenPt.X = winX;
            screenPt.Y = winY;
            clientPt.X = winX;
            clientPt.Y = winY;
            return mainHwnd;
        }
        screenPt.X = mainRect.Left + winX;
        screenPt.Y = mainRect.Top + winY;

        IntPtr topTarget = mainHwnd;
        if (desktop != IntPtr.Zero) {
            IntPtr[] above = ListWindowsAboveMain(desktop, mainHwnd, appPid, overlayPid);
            for (int i = 0; i < above.Length; i++) {
                RECT wr;
                if (GetWindowRect(above[i], out wr)) {
                    if (screenPt.X >= wr.Left && screenPt.X < wr.Right && screenPt.Y >= wr.Top && screenPt.Y < wr.Bottom) {
                        topTarget = above[i];
                        break;
                    }
                }
            }
        }

        // Walk down visible enabled children so buttons, menus, inputs, and list items receive input directly.
        IntPtr cur = topTarget;
        for (int depth = 0; depth < 16; depth++) {
            POINT local = screenPt;
            if (!ScreenToClient(cur, ref local)) break;
            IntPtr child = ChildWindowFromPointEx(cur, local, 0x0001 | 0x0002 | 0x0004);
            if (child == IntPtr.Zero || child == cur) break;
            cur = child;
        }

        clientPt = screenPt;
        ScreenToClient(cur, ref clientPt);
        return cur;
    }

    public static void ActivateWindow(IntPtr hwnd) {
        PostMessageW(hwnd, 0x0006, (IntPtr)1, IntPtr.Zero);                      // WM_ACTIVATE (WA_ACTIVE)
        PostMessageW(hwnd, 0x0007, IntPtr.Zero, IntPtr.Zero);                    // WM_SETFOCUS
    }

    public static IntPtr MoveAt(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid, int winX, int winY) {
        POINT clientPt;
        POINT screenPt;
        IntPtr target = ResolveTargetAtPoint(desktop, mainHwnd, appPid, overlayPid, winX, winY, out clientPt, out screenPt);
        IntPtr lp = (IntPtr)((clientPt.Y << 16) | (clientPt.X & 0xFFFF));
        PostMessageW(target, 0x0200, IntPtr.Zero, lp);                           // WM_MOUSEMOVE
        return target;
    }

    public static IntPtr ClickAt(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid, int winX, int winY, string button, bool doubleClick, out bool ok) {
        POINT clientPt;
        POINT screenPt;
        IntPtr target = ResolveTargetAtPoint(desktop, mainHwnd, appPid, overlayPid, winX, winY, out clientPt, out screenPt);
        IntPtr lp = (IntPtr)((clientPt.Y << 16) | (clientPt.X & 0xFFFF));
        ActivateWindow(mainHwnd);
        if (target != mainHwnd) {
            ActivateWindow(target);
        }
        ok = PostMessageW(target, 0x0200, IntPtr.Zero, lp);                      // WM_MOUSEMOVE
        if (!ok) return target;
        uint down = 0x0201; uint up = 0x0202; uint dbl = 0x0203; int wp = 1;
        if (button == "right") { down = 0x0204; up = 0x0205; dbl = 0x0206; wp = 2; }
        else if (button == "middle") { down = 0x0207; up = 0x0208; dbl = 0x0209; wp = 16; }
        ok = PostMessageW(target, down, (IntPtr)wp, lp);
        if (!ok) return target;
        Thread.Sleep(10);
        ok = PostMessageW(target, up, IntPtr.Zero, lp);
        if (ok && doubleClick) {
            Thread.Sleep(30);
            ok = PostMessageW(target, dbl, (IntPtr)wp, lp);
            if (ok) {
                Thread.Sleep(10);
                ok = PostMessageW(target, up, IntPtr.Zero, lp);
            }
        }
        return target;
    }

    public static bool CharTo(IntPtr hwnd, int ch) {
        return PostMessageW(hwnd, 0x0102, (IntPtr)ch, IntPtr.Zero);              // WM_CHAR
    }

    public static bool KeyTo(IntPtr hwnd, int vk) {
        PostMessageW(hwnd, 0x0100, (IntPtr)vk, IntPtr.Zero);                     // WM_KEYDOWN
        return PostMessageW(hwnd, 0x0101, (IntPtr)vk, IntPtr.Zero);              // WM_KEYUP
    }

    public static bool KeyChord(IntPtr hwnd, int[] mods, int vk) {
        ActivateWindow(hwnd);
        foreach (int m in mods) { PostMessageW(hwnd, 0x0100, (IntPtr)m, IntPtr.Zero); }
        PostMessageW(hwnd, 0x0100, (IntPtr)vk, IntPtr.Zero);
        bool ok = PostMessageW(hwnd, 0x0101, (IntPtr)vk, IntPtr.Zero);
        for (int i = mods.Length - 1; i >= 0; i--) { PostMessageW(hwnd, 0x0101, (IntPtr)mods[i], IntPtr.Zero); }
        return ok;
    }

    public static bool WheelAt(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid, int winX, int winY, int deltaX, int deltaY) {
        POINT clientPt;
        POINT screenPt;
        IntPtr target = ResolveTargetAtPoint(desktop, mainHwnd, appPid, overlayPid, winX, winY, out clientPt, out screenPt);
        // WM_MOUSEWHEEL / WM_MOUSEHWHEEL lParam uses SCREEN coordinates per Win32 spec.
        IntPtr screenLp = (IntPtr)((screenPt.Y << 16) | (screenPt.X & 0xFFFF));
        bool ok = true;
        if (deltaY != 0) {
            int wheelDelta = -deltaY;
            if (Math.Abs(wheelDelta) < 60) { wheelDelta = wheelDelta > 0 ? 120 : -120; }
            IntPtr wp = (IntPtr)((wheelDelta & 0xFFFF) << 16);
            ok = PostMessageW(target, 0x020A, wp, screenLp);                     // WM_MOUSEWHEEL
        }
        if (deltaX != 0) {
            int hDelta = deltaX;
            if (Math.Abs(hDelta) < 60) { hDelta = hDelta > 0 ? 120 : -120; }
            IntPtr hwp = (IntPtr)((hDelta & 0xFFFF) << 16);
            ok = PostMessageW(target, 0x020E, hwp, screenLp) && ok;              // WM_MOUSEHWHEEL
        }
        return ok;
    }

    public static bool DragAt(IntPtr desktop, IntPtr mainHwnd, int appPid, int overlayPid, int fromX, int fromY, int toX, int toY) {
        POINT startClient;
        POINT startScreen;
        IntPtr target = ResolveTargetAtPoint(desktop, mainHwnd, appPid, overlayPid, fromX, fromY, out startClient, out startScreen);
        RECT mainRect;
        POINT endClient;
        if (GetWindowRect(mainHwnd, out mainRect)) {
            endClient.X = mainRect.Left + toX;
            endClient.Y = mainRect.Top + toY;
            ScreenToClient(target, ref endClient);
        } else {
            endClient.X = toX;
            endClient.Y = toY;
        }
        IntPtr startLp = (IntPtr)((startClient.Y << 16) | (startClient.X & 0xFFFF));
        IntPtr endLp = (IntPtr)((endClient.Y << 16) | (endClient.X & 0xFFFF));
        ActivateWindow(mainHwnd);
        if (target != mainHwnd) { ActivateWindow(target); }
        if (!PostMessageW(target, 0x0200, IntPtr.Zero, startLp)) return false;   // WM_MOUSEMOVE
        if (!PostMessageW(target, 0x0201, (IntPtr)1, startLp)) return false;     // WM_LBUTTONDOWN
        Thread.Sleep(10);
        const int steps = 10;
        for (int i = 1; i <= steps; i++) {
            int ix = startClient.X + ((endClient.X - startClient.X) * i) / steps;
            int iy = startClient.Y + ((endClient.Y - startClient.Y) * i) / steps;
            IntPtr stepLp = (IntPtr)((iy << 16) | (ix & 0xFFFF));
            PostMessageW(target, 0x0200, (IntPtr)1, stepLp);                     // WM_MOUSEMOVE + MK_LBUTTON
            Thread.Sleep(6);
        }
        return PostMessageW(target, 0x0202, IntPtr.Zero, endLp);                 // WM_LBUTTONUP
    }
}
"@

[EtaDesktop]::EnableDpiAwareness()

function Write-Reply($obj) {
  $obj["id"] = $script:currentId
  $json = $obj | ConvertTo-Json -Compress -Depth 6
  $stdout.WriteLine($json)
  $stdout.Flush()
}

function Get-Editable([IntPtr]$hwnd, [IntPtr]$preferredHwnd) {
  if ($preferredHwnd -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($preferredHwnd)) {
    try {
      $prefEl = [System.Windows.Automation.AutomationElement]::FromHandle($preferredHwnd)
      if ($null -ne $prefEl) {
        $prefPat = $null
        if ($prefEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$prefPat)) {
          return $prefEl
        }
      }
    } catch { }
  }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root) { return $null }
  foreach ($type in @([System.Windows.Automation.ControlType]::Edit, [System.Windows.Automation.ControlType]::Document)) {
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
    $found = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($null -ne $found) { return $found }
  }
  return $null
}

function Read-ControlText([IntPtr]$hwnd, [IntPtr]$preferredHwnd) {
  $edit = Get-Editable $hwnd $preferredHwnd
  if ($null -ne $edit) {
    # Prefer active text selection (TextPattern.GetSelection) if present.
    $textPat = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$textPat)) {
      try {
        $ranges = $textPat.GetSelection()
        if ($null -ne $ranges -and $ranges.Length -gt 0) {
          $sel = [string]$ranges[0].GetText(65536)
          if ($sel.Length -gt 0) { return $sel }
        }
      } catch { }
    }
    $valPat = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valPat)) {
      try {
        $val = [string]$valPat.Current.Value
        if ($val.Length -gt 0) { return $val }
      } catch { }
    }
    if ($null -ne $textPat) {
      try {
        $all = [string]$textPat.DocumentRange.GetText(65536)
        if ($all.Length -gt 0) { return $all }
      } catch { }
    }
  }
  if ($preferredHwnd -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($preferredHwnd)) {
    $raw = [EtaDesktop]::ReadWindowText($preferredHwnd)
    if ($raw.Length -gt 0) { return $raw }
  }
  return ""
}

function Complete-FileDialogUia([IntPtr]$dlgHwnd, [string]$valueText, [string]$editAutoId, [string]$confirmAutoId) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($dlgHwnd)
    if ($null -eq $root) { return $false }
    $editElem = $null
    foreach ($candidateId in @($editAutoId, "1148", "FileNameControlHost", "1152")) {
      if ([string]::IsNullOrEmpty($candidateId)) { continue }
      $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $candidateId)
      $found = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
      if ($null -ne $found) { $editElem = $found; break }
    }
    if ($null -eq $editElem) { return $false }
    $valPat = $null
    if (-not $editElem.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valPat)) {
      return $false
    }
    $valPat.SetValue($valueText)
    $btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $(if ([string]::IsNullOrEmpty($confirmAutoId)) { "1" } else { $confirmAutoId }))
    $btnElem = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    if ($null -ne $btnElem) {
      $invPat = $null
      if ($btnElem.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) {
        $invPat.Invoke()
        return $true
      }
    }
    $null = [EtaDesktop]::PostMessageW($dlgHwnd, 0x0111, [IntPtr]1, [IntPtr]::Zero)
    return $true
  } catch {
    return $false
  }
}

$state = @{
  desktop = [IntPtr]::Zero
  hwnd = [IntPtr]::Zero
  focusedHwnd = [IntPtr]::Zero
  process = [IntPtr]::Zero
  pid = 0
  name = ""
  width = 1280
  height = 800
  fitted = $false
  overlay = [IntPtr]::Zero
  overlayPid = 0
  returnDesktop = [IntPtr]::Zero
  returnDesktopName = "Default"
  selectAll = $false
}

while ($true) {
  $line = $stdin.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim() -eq "") { continue }
  try {
    $request = $line | ConvertFrom-Json
  } catch {
    Write-Reply @{ ok = $false; error = "bad_request" }
    continue
  }
  $script:currentId = $request.id

  try {
    switch ($request.cmd) {
      "launch" {
        $state.name = [string]$request.desktop
        $state.width = [int]$request.width
        $state.height = [int]$request.height
        $state.fitted = $false
        $state.focusedHwnd = [IntPtr]::Zero
        $desktop = [EtaDesktop]::CreateDesktopW($state.name, [IntPtr]::Zero, [IntPtr]::Zero, 0, 0x10000000, [IntPtr]::Zero)
        if ($desktop -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $false; error = "create_desktop_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        $state.desktop = $desktop
        $si = New-Object EtaDesktop+STARTUPINFO
        $si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si)
        $si.lpDesktop = $state.name
        $si.dwFlags = 0x00000001
        $si.wShowWindow = 1
        $pi = New-Object EtaDesktop+PROCESS_INFORMATION
        $target = [string]$request.target
        # A bare name has to be looked up first: CreateProcessW takes the application path, not a
        # PATH search, and an empty working directory is itself invalid (Win32 123).
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
          $found = Get-Command -Name $target -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
          if ($null -ne $found) {
            $target = $found.Source
          } else {
            # Also check Windows App Paths registry and common Program Files install locations so
            # desktop apps not on PATH (e.g. blender.exe) launch directly by bare name.
            $exeName = if ($target.EndsWith(".exe", [System.StringComparison]::OrdinalIgnoreCase)) { $target } else { "$target.exe" }
            foreach ($hive in @("HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exeName", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exeName")) {
              if (Test-Path -LiteralPath $hive) {
                $val = (Get-ItemProperty -LiteralPath $hive -ErrorAction SilentlyContinue).'(default)'
                if ($val -and (Test-Path -LiteralPath $val -PathType Leaf)) { $target = $val; break }
              }
            }
            if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
              $stem = [System.IO.Path]::GetFileNameWithoutExtension($exeName)
              $pf86 = [System.Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
              foreach ($root in @($env:ProgramFiles, $pf86, (Join-Path $env:LOCALAPPDATA "Programs"))) {
                if (-not $root -or -not (Test-Path -LiteralPath $root)) { continue }
                $match = Get-ChildItem -LiteralPath $root -Directory -Filter "*$stem*" -ErrorAction SilentlyContinue |
                  ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -Filter $exeName -Recurse -Depth 2 -ErrorAction SilentlyContinue } |
                  Select-Object -First 1
                if ($null -ne $match) { $target = $match.FullName; break }
              }
            }
          }
        }
        $workingDirectory = Split-Path -Parent $target
        if ([string]::IsNullOrEmpty($workingDirectory)) { $workingDirectory = $env:SystemRoot }
        $arguments = @($request.args)
        $quotedArgs = @()
        foreach ($a in $arguments) {
          $s = [string]$a
          if ($s -match '[\s"]') {
            $quotedArgs += '"' + ($s -replace '"', '\"') + '"'
          } else {
            $quotedArgs += $s
          }
        }
        $cmdLine = if ($quotedArgs.Count -gt 0) { '"' + $target + '" ' + ($quotedArgs -join " ") } else { $null }
        $created = [EtaDesktop]::CreateProcessW($target, $cmdLine, [IntPtr]::Zero, [IntPtr]::Zero, $false, 0x00000010, [IntPtr]::Zero, $workingDirectory, [ref]$si, [ref]$pi)
        if (-not $created) {
          Write-Reply @{ ok = $false; error = "create_process_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        $state.process = $pi.hProcess
        $state.pid = $pi.dwProcessId
        $hwnd = [IntPtr]::Zero
        for ($i = 0; $i -lt 60 -and $hwnd -eq [IntPtr]::Zero; $i++) {
          Start-Sleep -Milliseconds 200
          $hwnd = [EtaDesktop]::LargestWindow($state.desktop, $state.pid, $state.overlayPid)
        }
        if ($hwnd -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $false; error = "window_not_found"; pid = $state.pid }
          continue
        }
        $state.hwnd = $hwnd
        $null = [EtaDesktop]::FitToViewport($hwnd, $state.width, $state.height)
        $state.fitted = $true
        Start-Sleep -Milliseconds 150
        $parts = [EtaDesktop]::Describe($hwnd).Split([char]1)
        $rect = New-Object EtaDesktop+RECT
        $null = [EtaDesktop]::GetWindowRect($hwnd, [ref]$rect)
        Write-Reply @{
          ok = $true; pid = $state.pid; hwnd = [int64]$hwnd
          className = $parts[0]; title = $parts[1]
          width = [math]::Max($rect.Right - $rect.Left, 1); height = [math]::Max($rect.Bottom - $rect.Top, 1)
        }
      }
      "attach" {
        # Adopt a desktop and the app still running on it, after the host that launched them lost
        # the realm (a host restart, a crash). Nothing is created and nothing is ended: the window
        # that keeps the user's unsaved work simply gets its realm back.
        $state.name = [string]$request.desktop
        $state.width = [int]$request.width
        $state.height = [int]$request.height
        $state.fitted = $true
        $state.focusedHwnd = [IntPtr]::Zero
        $desktop = [EtaDesktop]::OpenDesktopW($state.name, 0, $false, 0x00000001 -bor 0x00000002 -bor 0x00000008 -bor 0x00000100)
        if ($desktop -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $false; error = "open_desktop_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        $state.desktop = $desktop
        $hwnd = [EtaDesktop]::LargestWindow($state.desktop, 0, $state.overlayPid)
        if ($hwnd -eq [IntPtr]::Zero) {
          $null = [EtaDesktop]::CloseDesktop($state.desktop)
          $state.desktop = [IntPtr]::Zero
          Write-Reply @{ ok = $false; error = "window_gone" }
          continue
        }
        $ownerPid = 0
        $null = [EtaDesktop]::GetWindowThreadProcessId($hwnd, [ref]$ownerPid)
        $state.hwnd = $hwnd
        $state.pid = [int]$ownerPid
        $parts = [EtaDesktop]::Describe($hwnd).Split([char]1)
        $rect = New-Object EtaDesktop+RECT
        $null = [EtaDesktop]::GetWindowRect($hwnd, [ref]$rect)
        Write-Reply @{
          ok = $true; pid = $state.pid; hwnd = [int64]$hwnd
          className = $parts[0]; title = $parts[1]
          width = [math]::Max($rect.Right - $rect.Left, 1); height = [math]::Max($rect.Bottom - $rect.Top, 1)
        }
      }
      "capture" {
        if ($state.hwnd -eq [IntPtr]::Zero -or -not [EtaDesktop]::IsWindow($state.hwnd)) {
          $state.hwnd = [EtaDesktop]::LargestWindow($state.desktop, $state.pid, $state.overlayPid)
          $state.fitted = $false
          if ($state.hwnd -eq [IntPtr]::Zero) { Write-Reply @{ ok = $false; error = "window_gone" }; continue }
        }
        $rect = New-Object EtaDesktop+RECT
        $null = [EtaDesktop]::GetWindowRect($state.hwnd, [ref]$rect)
        $w = [math]::Max($rect.Right - $rect.Left, 1)
        $h = [math]::Max($rect.Bottom - $rect.Top, 1)
        # Resize once if oversized so PrintWindow never silently crops right/bottom edges,
        # without thrashing apps that enforce a larger minimum window size.
        if (-not $state.fitted -and ($w -gt ($state.width + 16) -or $h -gt ($state.height + 16))) {
          $null = [EtaDesktop]::FitToViewport($state.hwnd, $state.width, $state.height)
          $state.fitted = $true
          Start-Sleep -Milliseconds 80
          $null = [EtaDesktop]::GetWindowRect($state.hwnd, [ref]$rect)
          $w = [math]::Max($rect.Right - $rect.Left, 1)
          $h = [math]::Max($rect.Bottom - $rect.Top, 1)
        }
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $hdc = $g.GetHdc()
        $painted = [EtaDesktop]::PrintWindowSmart($state.hwnd, $hdc)
        $g.ReleaseHdc($hdc)

        # Composite visible menus, dropdowns, popups, and modal dialogs strictly ABOVE mainHwnd
        # in bottom-to-top Z-order so the agent sees everything without overwriting mainHwnd with
        # unrelated background windows.
        $aboveWindows = [EtaDesktop]::ListWindowsAboveMain($state.desktop, $state.hwnd, [int]$state.pid, $state.overlayPid)
        for ($zi = $aboveWindows.Length - 1; $zi -ge 0; $zi--) {
          $win = $aboveWindows[$zi]
          $cr = New-Object EtaDesktop+RECT
          if (-not [EtaDesktop]::GetWindowRect($win, [ref]$cr)) { continue }
          $cw = $cr.Right - $cr.Left
          $ch = $cr.Bottom - $cr.Top
          if ($cw -lt 4 -or $ch -lt 4 -or $cw -gt 4096 -or $ch -gt 4096) { continue }
          $ox = $cr.Left - $rect.Left
          $oy = $cr.Top - $rect.Top
          if ($ox + $cw -le 0 -or $oy + $ch -le 0 -or $ox -ge $w -or $oy -ge $h) { continue }
          try {
            $childBmp = New-Object System.Drawing.Bitmap($cw, $ch)
            $cg = [System.Drawing.Graphics]::FromImage($childBmp)
            $chdc = $cg.GetHdc()
            $cPainted = [EtaDesktop]::PrintWindowSmart($win, $chdc)
            $cg.ReleaseHdc($chdc)
            $cg.Dispose()
            if ($cPainted) {
              $g.DrawImageUnscaled($childBmp, $ox, $oy)
            }
            $childBmp.Dispose()
          } catch { }
        }

        $g.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $base64 = [Convert]::ToBase64String($ms.ToArray())
        $ms.Dispose()
        $parts = [EtaDesktop]::Describe($state.hwnd).Split([char]1)
        Write-Reply @{ ok = $true; base64 = $base64; width = $w; height = $h; painted = $painted; title = $parts[1] }
      }
      "read_text" {
        $txt = Read-ControlText $state.hwnd $state.focusedHwnd
        Write-Reply @{ ok = $true; text = $txt }
      }
      "type" {
        $text = [string]$request.text
        $edit = Get-Editable $state.hwnd $state.focusedHwnd
        $editHwnd = [IntPtr]::Zero
        $isDocument = $false
        if ($null -ne $edit) {
          try { $editHwnd = [IntPtr]$edit.Current.NativeWindowHandle } catch { $editHwnd = [IntPtr]::Zero }
          try { $isDocument = ($edit.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) } catch { $isDocument = $false }
        }
        $how = "none"
        $enterHandled = $false
        if ($null -ne $edit) {
          $pattern = $null
          if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
            $current = ""
            if (-not $state.selectAll) {
              try { $current = [string]$pattern.Current.Value } catch { $current = "" }
            }
            $state.selectAll = $false
            $payload = $text
            if ($request.submit -and $isDocument) {
              $payload = $text + [string][char]13 + [string][char]10
              $enterHandled = $true
            }
            $pattern.SetValue($current + $payload)
            $how = "value"
          }
        }
        if ($how -eq "none") {
          $state.selectAll = $false
          $charTarget = [IntPtr]::Zero
          if ($state.focusedHwnd -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($state.focusedHwnd)) {
            $charTarget = $state.focusedHwnd
          }
          if ($charTarget -eq [IntPtr]::Zero) {
            foreach ($clsName in @("Edit", "RichEdit20W", "RichEditD2DPT")) {
              $foundChild = [EtaDesktop]::FindWindowExW($state.hwnd, [IntPtr]::Zero, $clsName, $null)
              if ($foundChild -ne [IntPtr]::Zero) { $charTarget = $foundChild; break }
            }
          }
          if ($charTarget -eq [IntPtr]::Zero) { $charTarget = $state.hwnd }
          if ($charTarget -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($charTarget)) {
            foreach ($ch in $text.ToCharArray()) { $null = [EtaDesktop]::CharTo($charTarget, [int][char]$ch) }
            $how = "wm_char"
            if ($editHwnd -eq [IntPtr]::Zero) { $editHwnd = $charTarget }
          }
        }
        if ($request.submit -and -not $enterHandled) {
          if ($editHwnd -ne [IntPtr]::Zero -and [EtaDesktop]::CharTo($editHwnd, 13)) {
            $enterHandled = $true
          } else {
            $null = [EtaDesktop]::KeyTo($state.hwnd, 13)
          }
        }
        Write-Reply @{ ok = ($how -ne "none"); how = $how }
      }
      "overlay" {
        # The in-realm overlay (switch back + quick chat) is its own STA process on the realm
        # desktop, so a WinForms message loop never competes with this worker's command loop.
        $originDesk = [EtaDesktop]::InputDesktopName()
        if (-not [string]::IsNullOrEmpty($originDesk) -and $originDesk -ne $state.name) {
          $state.returnDesktopName = $originDesk
        }
        $overlayScript = [string]$request.script
        $exe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
        $overlayArgs = @("-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", ('"' + $overlayScript + '"'))
        if ($request.chatFile) { $overlayArgs += @("-ChatFile", ('"' + [string]$request.chatFile + '"')) }
        if ($request.statusFile) { $overlayArgs += @("-StatusFile", ('"' + [string]$request.statusFile + '"')) }
        if ($request.readyFile) { $overlayArgs += @("-ReadyFile", ('"' + [string]$request.readyFile + '"')) }
        if ($request.title) { $overlayArgs += @("-Title", ('"' + [string]$request.title + '"')) }
        $overlayArgs += @("-ReturnDesktop", ('"' + [string]$state.returnDesktopName + '"'))
        $overlayCmd = '"' + $exe + '" ' + ($overlayArgs -join " ")
        $osi = New-Object EtaDesktop+STARTUPINFO
        $osi.cb = [Runtime.InteropServices.Marshal]::SizeOf($osi)
        $osi.lpDesktop = $state.name
        $osi.dwFlags = 0x00000001
        $osi.wShowWindow = 1
        $opi = New-Object EtaDesktop+PROCESS_INFORMATION
        $started = [EtaDesktop]::CreateProcessW($exe, $overlayCmd, [IntPtr]::Zero, [IntPtr]::Zero, $false, 0x00000010, [IntPtr]::Zero, $env:SystemRoot, [ref]$osi, [ref]$opi)
        if (-not $started) {
          Write-Reply @{ ok = $false; error = "overlay_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        $state.overlay = $opi.hProcess
        $state.overlayPid = [int]$opi.dwProcessId
        Write-Reply @{ ok = $true; pid = $opi.dwProcessId; returnDesktop = $state.returnDesktopName }
      }
      "promote" {
        if ($state.hwnd -eq [IntPtr]::Zero -or -not [EtaDesktop]::IsWindow($state.hwnd)) {
          Write-Reply @{ ok = $false; error = "window_gone" }
          continue
        }
        $current = [EtaDesktop]::OpenInputDesktop(0, $false, 0x10000000)
        if ($current -ne [IntPtr]::Zero) {
          if ($state.returnDesktop -ne [IntPtr]::Zero) {
            $null = [EtaDesktop]::CloseDesktop($state.returnDesktop)
          }
          $state.returnDesktop = $current
        }
        $switched = [EtaDesktop]::SwitchDesktop($state.desktop)
        if (-not $switched) {
          $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
          Write-Reply @{ ok = $false; error = "switch_desktop_failed"; code = $code }
          continue
        }
        $null = Start-Sleep -Milliseconds 150
        $live = [EtaDesktop]::InputDesktopName()
        if ($live -ne $state.name) {
          Write-Reply @{ ok = $false; error = "switch_not_visible"; actual = $live }
          continue
        }
        Write-Reply @{ ok = $true; returnDesktop = $state.returnDesktopName }
      }
      "demote" {
        $back = $state.returnDesktop
        if ($back -eq [IntPtr]::Zero) {
          $backName = if ([string]::IsNullOrEmpty($state.returnDesktopName)) { "Default" } else { $state.returnDesktopName }
          $back = [EtaDesktop]::OpenDesktopW($backName, 0, $false, 0x10000000)
        }
        if ($back -eq [IntPtr]::Zero) { $back = [EtaDesktop]::OpenDesktopW("Default", 0, $false, 0x10000000) }
        if ($back -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $false; error = "open_default_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        $switched = [EtaDesktop]::SwitchDesktop($back)
        if ($state.returnDesktop -ne [IntPtr]::Zero) {
          $null = [EtaDesktop]::CloseDesktop($state.returnDesktop)
          $state.returnDesktop = [IntPtr]::Zero
        } else {
          $null = [EtaDesktop]::CloseDesktop($back)
        }
        if (-not $switched) {
          Write-Reply @{ ok = $false; error = "switch_back_failed"; code = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
          continue
        }
        Write-Reply @{ ok = $true }
      }
      "close_overlay" {
        $killed = $false
        if ($state.overlay -ne [IntPtr]::Zero) {
          try {
            $null = [EtaDesktop]::TerminateProcess($state.overlay, 0)
            $killed = $true
          } catch { $killed = $false }
          $null = [EtaDesktop]::CloseHandle($state.overlay)
          $state.overlay = [IntPtr]::Zero
          $state.overlayPid = 0
        }
        Write-Reply @{ ok = $true; killed = $killed }
      }
      "key" {
        $map = @{
          "enter" = 13; "return" = 13; "tab" = 9; "escape" = 27; "esc" = 27; "space" = 32; "spacebar" = 32;
          "backspace" = 8; "bksp" = 8; "delete" = 46; "del" = 46; "insert" = 45; "ins" = 45;
          "up" = 38; "arrowup" = 38; "down" = 40; "arrowdown" = 40; "left" = 37; "arrowleft" = 37; "right" = 39; "arrowright" = 39;
          "home" = 36; "end" = 35; "pageup" = 33; "pgup" = 33; "pagedown" = 34; "pgdn" = 34;
          "capslock" = 20; "printscreen" = 44; "numlock" = 144;
          "f1" = 112; "f2" = 113; "f3" = 114; "f4" = 115; "f5" = 116; "f6" = 117;
          "f7" = 118; "f8" = 119; "f9" = 120; "f10" = 121; "f11" = 122; "f12" = 123;
          "f13" = 124; "f14" = 125; "f15" = 126; "f16" = 127; "f17" = 128; "f18" = 129;
          "f19" = 130; "f20" = 131; "f21" = 132; "f22" = 133; "f23" = 134; "f24" = 135
        }
        $raw = ([string]$request.key).Trim()
        $name = $raw.ToLowerInvariant()
        $hasCtrl = ($name -match "(^|\+)(control|ctrl|meta)\+")
        $hasShift = ($name -match "(^|\+)shift\+")
        $hasAlt = ($name -match "(^|\+)alt\+")
        $shortcut = $raw -replace "(?i)(control|ctrl|meta|alt|shift)\+", ""
        $shortLower = $shortcut.ToLowerInvariant()

        $edit = Get-Editable $state.hwnd $state.focusedHwnd
        $pattern = $null
        $hasValue = ($null -ne $edit -and $edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern))
        $editHwnd = [IntPtr]::Zero
        if ($null -ne $edit) {
          try { $editHwnd = [IntPtr]$edit.Current.NativeWindowHandle } catch { $editHwnd = [IntPtr]::Zero }
        }

        # Never forward OS clipboard shortcuts (Ctrl+C / Ctrl+V) to windows on WinSta0:
        # all realms share WinSta0's clipboard, so copy/paste is isolated in VirtualClipboard.
        if ($hasCtrl -and -not $hasShift -and -not $hasAlt -and ($shortLower -eq "c" -or $shortLower -eq "v")) {
          Write-Reply @{ ok = $true; how = "clipboard_isolated"; key = $raw }
          continue
        }

        if ($hasCtrl -and -not $hasShift -and -not $hasAlt -and $shortLower -eq "a") {
          $state.selectAll = $true
          if ($editHwnd -ne [IntPtr]::Zero) {
            $null = [EtaDesktop]::PostMessageW($editHwnd, 0x00B1, [IntPtr]::Zero, [IntPtr](-1))
          }
          Write-Reply @{ ok = $true; how = "select_all" }
          continue
        }

        if ($hasCtrl -and -not $hasShift -and -not $hasAlt -and $shortLower -eq "x" -and $hasValue) {
          $pattern.SetValue("")
          $state.selectAll = $false
          Write-Reply @{ ok = $true; how = "cut_clear" }
          continue
        }

        if ($hasCtrl -and -not $hasShift -and -not $hasAlt -and $shortLower -eq "z" -and $editHwnd -ne [IntPtr]::Zero) {
          # WM_UNDO (0x0304) works cleanly on Edit/RichEdit without inserting a literal 'z'.
          $null = [EtaDesktop]::PostMessageW($editHwnd, 0x0304, [IntPtr]::Zero, [IntPtr]::Zero)
          $state.selectAll = $false
          Write-Reply @{ ok = $true; how = "wm_undo" }
          continue
        }

        if (-not $hasCtrl -and -not $hasShift -and -not $hasAlt -and ($shortLower -eq "backspace" -or $shortLower -eq "delete" -or $shortLower -eq "del" -or $shortLower -eq "bksp")) {
          if ($hasValue) {
            $current = ""
            try { $current = [string]$pattern.Current.Value } catch { $current = "" }
            if ($state.selectAll) {
              $pattern.SetValue("")
              $state.selectAll = $false
            } elseif ($current.Length -gt 0 -and ($shortLower -eq "backspace" -or $shortLower -eq "bksp")) {
              $pattern.SetValue($current.Substring(0, $current.Length - 1))
            }
            Write-Reply @{ ok = $true; how = "value_delete" }
            continue
          }
        }

        $state.selectAll = $false
        $vk = $map[$name]
        if ($null -eq $vk) { $vk = $map[$shortLower] }
        if ($null -eq $vk -and $shortcut.Length -eq 1) {
          $ch = [char]$shortcut[0]
          $scan = [EtaDesktop]::VkKeyScanW($ch)
          if ($scan -ne -1) {
            $vk = $scan -band 0xFF
          } else {
            $vk = [int][char]$shortcut.ToUpperInvariant()
          }
        }
        if ($null -eq $vk) { Write-Reply @{ ok = $false; error = "unknown_key" }; continue }

        # On a text-editable control, posting WM_KEYDOWN with VK_CONTROL does not set the thread's
        # async key-state bit, so TranslateMessage would type a literal letter into the document.
        if ($hasCtrl -and $hasValue) {
          Write-Reply @{ ok = $true; how = "ctrl_noop"; key = $raw }
          continue
        }

        $targetHwnd = if ($editHwnd -ne [IntPtr]::Zero) { $editHwnd } elseif ($state.focusedHwnd -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($state.focusedHwnd)) { $state.focusedHwnd } else { $state.hwnd }
        $sent = $false
        if ($hasCtrl -or $hasShift -or $hasAlt) {
          $mods = New-Object System.Collections.Generic.List[int]
          if ($hasCtrl) { $mods.Add(0x11) }
          if ($hasShift) { $mods.Add(0x10) }
          if ($hasAlt) { $mods.Add(0x12) }
          $sent = [EtaDesktop]::KeyChord($targetHwnd, $mods.ToArray(), $vk)
        } elseif ($vk -eq 13) {
          if ($hasValue -and $edit.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) {
            $current = ""
            try { $current = [string]$pattern.Current.Value } catch { $current = "" }
            $pattern.SetValue($current + [string][char]13 + [string][char]10)
            $sent = $true
          } elseif ($editHwnd -ne [IntPtr]::Zero) {
            $sent = [EtaDesktop]::CharTo($editHwnd, 13)
          }
        }
        if (-not $sent) {
          $sent = [EtaDesktop]::KeyTo($targetHwnd, $vk)
        }
        Write-Reply @{ ok = $sent; vk = $vk }
      }
      "move" {
        $x = [int]$request.x; $y = [int]$request.y
        $hit = [EtaDesktop]::MoveAt($state.desktop, $state.hwnd, [int]$state.pid, $state.overlayPid, $x, $y)
        Write-Reply @{ ok = ($hit -ne [IntPtr]::Zero); how = "wm_mousemove"; targetHwnd = [int64]$hit }
      }
      "click" {
        $x = [int]$request.x; $y = [int]$request.y
        $button = if ($request.button) { [string]$request.button } else { "left" }
        $dbl = [bool]$request.doubleClick
        $ok = $false
        $hit = [EtaDesktop]::ClickAt($state.desktop, $state.hwnd, [int]$state.pid, $state.overlayPid, $x, $y, $button, $dbl, [ref]$ok)
        if ($ok -and $hit -ne [IntPtr]::Zero) {
          $state.focusedHwnd = $hit
        }
        Write-Reply @{ ok = [bool]$ok; how = $(if ($ok) { "click" } else { "none" }); targetHwnd = [int64]$hit }
      }
      "scroll" {
        $x = if ($null -ne $request.x) { [int]$request.x } else { [int]($state.width / 2) }
        $y = if ($null -ne $request.y) { [int]$request.y } else { [int]($state.height / 2) }
        $dx = if ($null -ne $request.deltaX) { [int]$request.deltaX } else { 0 }
        $dy = if ($null -ne $request.deltaY) { [int]$request.deltaY } else { 0 }
        $sent = [EtaDesktop]::WheelAt($state.desktop, $state.hwnd, [int]$state.pid, $state.overlayPid, $x, $y, $dx, $dy)
        Write-Reply @{ ok = [bool]$sent }
      }
      "drag" {
        $fx = [int]$request.fromX; $fy = [int]$request.fromY
        $tx = [int]$request.toX; $ty = [int]$request.toY
        $sent = [EtaDesktop]::DragAt($state.desktop, $state.hwnd, [int]$state.pid, $state.overlayPid, $fx, $fy, $tx, $ty)
        Write-Reply @{ ok = [bool]$sent; how = "drag" }
      }
      "find_dialog" {
        if ($state.desktop -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $true; found = $false }
          continue
        }
        $targetPid = if ($request.rootPid) { [int]$request.rootPid } else { [int]$state.pid }
        $dlg = [EtaDesktop]::FindFileDialog($state.desktop, $targetPid)
        if ($dlg -eq [IntPtr]::Zero) {
          Write-Reply @{ ok = $true; found = $false }
          continue
        }
        $dlgPid = 0
        $null = [EtaDesktop]::GetWindowThreadProcessId($dlg, [ref]$dlgPid)
        $parts = [EtaDesktop]::Describe($dlg).Split([char]1)
        Write-Reply @{
          ok = $true; found = $true; hwnd = [int64]$dlg; pid = [int]$dlgPid
          className = $parts[0]; title = $parts[1]
        }
      }
      "complete_dialog" {
        $dlgHwnd = [IntPtr]::new([int64]$request.hwnd)
        $valText = [string]$request.valueText
        $editAuto = if ($request.editAutomationId) { [string]$request.editAutomationId } else { "1148" }
        $btnAuto = if ($request.confirmButtonAutomationId) { [string]$request.confirmButtonAutomationId } else { "1" }
        $done = Complete-FileDialogUia $dlgHwnd $valText $editAuto $btnAuto
        if (-not $done) {
          $editId = 1148
          if ($editAuto -match '^\d+$') { $editId = [int]$editAuto }
          $btnId = 1
          if ($btnAuto -match '^\d+$') { $btnId = [int]$btnAuto }
          $done = [EtaDesktop]::CompleteFileDialog($dlgHwnd, $valText, $editId, $btnId)
        }
        $overwriteConfirmed = $false
        if ($done -and $request.autoConfirmOverwrite -and $state.desktop -ne [IntPtr]::Zero) {
          Start-Sleep -Milliseconds 150
          $targetPid = if ($request.rootPid) { [int]$request.rootPid } else { [int]$state.pid }
          $overwriteConfirmed = [bool][EtaDesktop]::ConfirmOverwriteIfAny($state.desktop, $dlgHwnd, $targetPid)
        }
        Write-Reply @{ ok = [bool]$done; completed = [bool]$done; overwriteConfirmed = [bool]$overwriteConfirmed }
      }
      "close" {
        # Let go of the desktop and the process handle without ending the app: a Computer Use app may
        # hold work that was never saved, so only the user, through an explicit confirmation, may end
        # it (the "terminate" command below).
        if ($state.returnDesktop -ne [IntPtr]::Zero) { $null = [EtaDesktop]::CloseDesktop($state.returnDesktop) }
        if ($state.process -ne [IntPtr]::Zero) { $null = [EtaDesktop]::CloseHandle($state.process) }
        if ($state.desktop -ne [IntPtr]::Zero) { $null = [EtaDesktop]::CloseDesktop($state.desktop) }
        $state.desktop = [IntPtr]::Zero
        $state.returnDesktop = [IntPtr]::Zero
        $state.hwnd = [IntPtr]::Zero
        $state.focusedHwnd = [IntPtr]::Zero
        $state.process = [IntPtr]::Zero
        Write-Reply @{ ok = $true; ended = $false }
        break
      }
      "terminate" {
        $ended = $false
        $ownerPid = 0
        if ($state.hwnd -ne [IntPtr]::Zero -and [EtaDesktop]::IsWindow($state.hwnd)) {
          $null = [EtaDesktop]::GetWindowThreadProcessId($state.hwnd, [ref]$ownerPid)
        }
        if ($state.process -ne [IntPtr]::Zero) {
          $ended = [bool][EtaDesktop]::TerminateProcess($state.process, 0)
          $null = [EtaDesktop]::CloseHandle($state.process)
        } elseif ($state.pid -gt 0) {
          $hProc = [EtaDesktop]::OpenProcess(0x0001, $false, [int]$state.pid)
          if ($hProc -ne [IntPtr]::Zero) {
            $ended = [bool][EtaDesktop]::TerminateProcess($hProc, 0)
            $null = [EtaDesktop]::CloseHandle($hProc)
          }
        }
        # For launcher-wrapped apps (e.g. Win11 Notepad), also end the actual window owner PID.
        if ($ownerPid -gt 0 -and [int]$ownerPid -ne [int]$state.pid) {
          $hOwner = [EtaDesktop]::OpenProcess(0x0001, $false, [int]$ownerPid)
          if ($hOwner -ne [IntPtr]::Zero) {
            if ([EtaDesktop]::TerminateProcess($hOwner, 0)) { $ended = $true }
            $null = [EtaDesktop]::CloseHandle($hOwner)
          }
        }
        if ($state.returnDesktop -ne [IntPtr]::Zero) { $null = [EtaDesktop]::CloseDesktop($state.returnDesktop) }
        if ($state.desktop -ne [IntPtr]::Zero) { $null = [EtaDesktop]::CloseDesktop($state.desktop) }
        $state.desktop = [IntPtr]::Zero
        $state.returnDesktop = [IntPtr]::Zero
        $state.hwnd = [IntPtr]::Zero
        $state.focusedHwnd = [IntPtr]::Zero
        $state.process = [IntPtr]::Zero
        Write-Reply @{ ok = $true; ended = $ended }
        break
      }
      default { Write-Reply @{ ok = $false; error = "unknown_command" } }
    }
  } catch {
    Write-Reply @{ ok = $false; error = "exception"; message = $_.Exception.Message }
  }
  if ($request.cmd -eq "close") { break }
}
`;
