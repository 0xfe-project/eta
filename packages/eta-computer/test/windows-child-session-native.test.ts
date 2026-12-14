import type {
  ChildSessionBackend,
  HiddenDesktopDispatchedMessage,
  UiaFileDialogInfo,
} from "../src/index";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  ChildSessionError,
  createPaintedPngBuffer,
  FileBrokerPolicy,
  ManagedRealm,
  NativeChildSessionBackend,
  NativeChildSessionHostClient,
  probeNativeChildSessionHost,
  resolveChildSessionHostBinary,
  runNativeChildSessionSelfTest,
  WindowsAppRealmDriver,
} from "../src/index";

const tempDirs: string[] = [];

function createTempWorkspace(): { root: string; projectDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "eta-cs-native-"));
  tempDirs.push(root);
  const projectDir = path.join(root, "workspace");
  fs.mkdirSync(projectDir, { recursive: true });
  return { root, projectDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("tier A WindowsAppRealmDriver native connection capabilities", () => {
  it("streams warm-on-subscribe live frames, syncs isolated session clipboard, delegates #32770 dialogs, and honors terminateApp", async () => {
    const { projectDir } = createTempWorkspace();
    const policy = new FileBrokerPolicy({ projectDir });
    const framePng = createPaintedPngBuffer(160, 100);
    const dispatched: HiddenDesktopDispatchedMessage[] = [];
    let sessionClipboard = "";
    let terminateCalls = 0;
    let activeDialog: UiaFileDialogInfo | null = null;
    const completedDialogs: string[] = [];

    const backend: ChildSessionBackend = {
      enableChildSessions: async () => {},
      connectLoopback: async (req) => ({
        childSessionId: 4,
        rdpConfig: req.rdpConfig,
        pid: 8899,
        title: () => "Blender 5.2 (Child Session)",
        viewport: () => req.viewport,
        launchTarget: async () => ({ pid: 8899 }),
        captureFrame: async () => ({
          buffer: framePng,
          mimeType: "image/png",
          viewport: req.viewport,
        }),
        dispatchInput: async (msg) => {
          dispatched.push(msg);
          if (msg.type === "key" && msg.key.toLowerCase() === "ctrl+c") {
            sessionClipboard = "copied-inside-child-session";
          }
          if (msg.type === "key" && msg.key.toLowerCase() === "ctrl+s") {
            activeDialog = {
              hwnd: "0x00112233",
              pid: 8899,
              title: "Save As",
              className: "#32770",
              mode: "save",
            };
          }
        },
        findModalFileDialog: async () => activeDialog,
        completeFileDialog: async (completeReq) => {
          completedDialogs.push(completeReq.valueText);
          activeDialog = null;
          return { completed: true, overwriteConfirmed: false };
        },
        readClipboard: async () => sessionClipboard,
        writeClipboard: async (text) => {
          sessionClipboard = text;
          return true;
        },
        terminateApp: async () => {
          terminateCalls += 1;
        },
        close: async () => {},
      }),
    };

    // No external uiaBackend supplied: driver must delegate #32770 dialog ops directly to the
    // Child Session connection's in-session agent methods.
    const driver = new WindowsAppRealmDriver({
      id: "tier_a_blender",
      target: "blender.exe",
      viewport: { width: 1280, height: 720, scaleFactor: 1 },
      probeOptions: {
        machineId: "win11-pro-workstation",
        platform: "win32",
        queryRegistryEdition: () => "Professional",
        queryChildSessionsEnabled: () => true,
        isServiceSession: () => false,
      },
      childSessionBackend: backend,
      fileBroker: policy,
    });

    expect(driver.tier).toBe("child_session");
    expect(driver.canPromote).toBe(false);

    const realm = new ManagedRealm(driver, { id: "realm_tier_a_native" });
    driver.bindRealm(realm);

    // 1. Warm-on-subscribe live frame streaming
    const receivedFrames: string[] = [];
    const unwatch = realm.watch((ev) => {
      if (ev.type === "frame") {
        receivedFrames.push(ev.frame.data);
      }
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(receivedFrames.length).toBeGreaterThanOrEqual(1);
    unwatch();
    const countAfterUnwatch = receivedFrames.length;
    await new Promise((r) => setTimeout(r, 600));
    expect(receivedFrames.length).toBe(countAfterUnwatch);

    // 2. Isolated Child Session clipboard sync (Ctrl+C reads private clipboard, Ctrl+V writes & sends chord)
    await realm.act([{ kind: "key", key: "Ctrl+C" }]);
    expect(realm.clipboard.readText()).toBe("copied-inside-child-session");

    realm.clipboard.writeText("pasted-from-eta-virtual-clipboard");
    await realm.act([{ kind: "key", key: "Ctrl+V" }]);
    expect(sessionClipboard).toBe("pasted-from-eta-virtual-clipboard");
    expect(
      dispatched.some(
        (m) => m.type === "key" && m.key.toLowerCase() === "ctrl+v",
      ),
    ).toBe(true);

    // 3. In-session #32770 Save As dialog interception
    const savePath = path.join(projectDir, "scene.blend");
    await driver.stageFiles([savePath], "write");
    await realm.act([{ kind: "key", key: "Ctrl+S" }]);
    expect(driver.dialogWatcher.state.status).toBe("intercepted_silent");
    expect(completedDialogs).toEqual([policy.resolvePath(savePath)]);

    // 4. Ordinary close never kills the app; explicit terminateApp does
    expect(terminateCalls).toBe(0);
    await driver.terminateApp();
    expect(terminateCalls).toBe(1);
    await realm.close();
    expect(terminateCalls).toBe(1);
  });
});

const nativeBinary =
  process.platform === "win32" ? resolveChildSessionHostBinary() : undefined;

describe.skipIf(!nativeBinary)(
  "native C++/Win32 eta-child-session-host.exe live verification",
  () => {
    it("probes WTS Child Sessions and live mstscax.dll ActiveX COM availability", () => {
      const probe = probeNativeChildSessionHost(nativeBinary);
      expect(probe).toBeDefined();
      expect(probe?.ok).toBe(true);
      expect(probe?.rdpControlAvailable).toBe(true);
      expect(probe?.rdpClsid).toMatch(
        /^MsRdpClient(8|9|10)NotSafeForScripting$/,
      );
      expect(typeof probe?.childSessionsEnabled).toBe("boolean");
      expect(probe?.binaryPath).toBe(nativeBinary);
    });

    it("passes native --self-test (MsRdpClient COM invariants, WIC PNG encoding, user-DACL Named Pipe IPC)", async () => {
      const res = await runNativeChildSessionSelfTest(nativeBinary);
      expect(res.ok).toBe(true);
      expect(res.rdpActiveXOk).toBe(true);
      expect(res.rejectedClipboardRedirect).toBe(true);
      expect(res.rejectedManualSyncOff).toBe(true);
      expect(res.wicPngOk).toBe(true);
      expect(res.wicPngBytes).toBeGreaterThan(32);
      expect(res.namedPipeAgentIpcOk).toBe(true);
    }, 20_000);

    it("responds to JSON-Lines --host ping and cleanly rejects clipboard sharing violations", async () => {
      const client = new NativeChildSessionHostClient(nativeBinary!);
      try {
        const ping = await client.call({ op: "ping" });
        expect(ping.ok).toBe(true);
        expect(ping.connected).toBe(false);

        const backend = new NativeChildSessionBackend({
          binaryPath: nativeBinary,
        });
        await expect(
          backend.connectLoopback({
            rdpConfig: {
              ConnectToChildSession: true,
              RedirectClipboard: true as unknown as false,
              ManualClipboardSyncEnabled: true,
              RedirectPrinters: false,
              RedirectDrives: false,
              RedirectSmartCards: false,
              RedirectDevices: false,
              AudioRedirectionMode: 2,
            },
            viewport: { width: 1280, height: 720, scaleFactor: 1 },
          }),
        ).rejects.toMatchObject({
          name: "ChildSessionError",
          code: "clipboard_sharing_violation",
        });
      } finally {
        await client.close(true);
      }
      expect(client.isClosed).toBe(true);
    }, 15_000);

    it("reports structured ChildSessionError when enableChildSessions cannot run on Windows Home or without elevation", async () => {
      const probe = probeNativeChildSessionHost(nativeBinary);
      if (probe?.ready) {
        return;
      }
      const backend = new NativeChildSessionBackend({
        binaryPath: nativeBinary,
      });
      await expect(backend.enableChildSessions()).rejects.toThrowError(
        ChildSessionError,
      );
    });
  },
);
