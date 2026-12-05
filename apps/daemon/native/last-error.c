/*
 * Calls a Win32 function and reads its GetLastError in native code, at once: see `invoke` in
 * apps/daemon/src/windows-api.ts for why (#367), and what it can and cannot call.
 *
 * Built into last-error-x64.dll by scripts/build-win32-shim.ts with a pinned zig; the DLL is
 * committed, and CI rebuilds it and checks the bytes match. It links nothing, not even kernel32:
 * GetLastError and SetLastError are handed in by `bind_errors`.
 */
typedef unsigned long long u64;
typedef u64 (*win32_call)(u64, u64, u64, u64, u64, u64, u64, u64, u64, u64, u64, u64, u64);
static unsigned int (*get_last_error)(void);
static void (*set_last_error)(unsigned int);

__declspec(dllexport) void bind_errors(void *get, void *set) {
  get_last_error = (unsigned int (*)(void))get;
  set_last_error = (void (*)(unsigned int))set;
}

static u64 invoke(void *f, unsigned int *code, u64 a0, u64 a1, u64 a2, u64 a3, u64 a4, u64 a5,
                  u64 a6, u64 a7, u64 a8, u64 a9, u64 a10, u64 a11, u64 a12) {
  set_last_error(0);
  u64 result = ((win32_call)f)(a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12);
  *code = get_last_error();
  return result;
}

__declspec(dllexport) void *call_pointer(void *f, unsigned int *code, u64 a0, u64 a1, u64 a2,
                                         u64 a3, u64 a4, u64 a5, u64 a6, u64 a7, u64 a8, u64 a9,
                                         u64 a10, u64 a11, u64 a12) {
  return (void *)invoke(f, code, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12);
}

__declspec(dllexport) int call_int(void *f, unsigned int *code, u64 a0, u64 a1, u64 a2, u64 a3,
                                   u64 a4, u64 a5, u64 a6, u64 a7, u64 a8, u64 a9, u64 a10,
                                   u64 a11, u64 a12) {
  return (int)invoke(f, code, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12);
}

/* With no C runtime there is no DllMain to call: the loader only needs an entry that says yes. */
int __stdcall DllMainCRTStartup(void *instance, unsigned int reason, void *reserved) {
  (void)instance;
  (void)reason;
  (void)reserved;
  return 1;
}
