/** Files from the disk to a real host behind a token, back to the disk, and left unsent at the end. */
import type { AgentView, ProjectView } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import extension from "../../src/ext/conversation";
import { recordCalls, withHostWire } from "../ext-support/host-wire";
import { renderWithHost } from "../ext-support/render-with-host";
import { baseUrl } from "../support/host";
import { tempDir } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";

const TOKEN = "files-token-0123456789";

async function opened() {
  let conversationId = "";
  const project = await tempDir("eta-tui-project-");
  const r = await renderWithHost({
    extensions: [extension],
    host: { token: TOKEN },
    columns: 240,
    seed: async (host) => {
      await withHostWire(
        host,
        async (wire) => {
          const made = async <T>(target: string, args: unknown) =>
            wire.call<T>(target, "create", args);
          const ids: string[] = [];
          for (const name of ["Ada", "Ben"])
            ids.push(
              (
                await made<{ agent: AgentView }>("agents", {
                  name,
                  model: "fake:fake-model",
                })
              ).agent.id,
            );
          const { project: kept } = await made<{ project: ProjectView }>(
            "projects",
            { path: project },
          );
          conversationId = (
            await made<{ conversation: { id: string } }>("conversations", {
              projectId: kept.id,
              agentIds: ids,
              stewardId: null,
            })
          ).conversation.id;
        },
        TOKEN,
      );
    },
  });
  await r.runCommand(`/open ${conversationId}`);
  await r.waitFor("@ a member to reach someone");
  const hosted = (id: string) =>
    fetch(`${baseUrl(r.host)}/attachments/${id}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
  return { r, conversationId, hosted };
}

async function startedIn(dir: string) {
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
  onTestFinished(() => cwd.mockRestore());
}

describe("files on a real host", () => {
  it("uploads in chunks, sends, and saves back byte for byte without replacing", async () => {
    const dir = await tempDir("eta-tui-files-");
    const bytes = Buffer.alloc(900 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    await writeFile(join(dir, "big data.bin"), bytes);
    await startedIn(dir);
    const { r, hosted } = await opened();
    const calls = recordCalls(r.wire);
    await r.type("/attach big data.bin");
    await r.press(KEYS.enter);
    await r.waitFor("+ big data.bin (900 KB)");
    await r.press(KEYS.enter);
    await r.waitFor("[file] big data.bin · 900 KB");
    const uploads = calls.filter((c) => c.action === "attach");
    expect(uploads).toHaveLength(3);
    const id = (uploads[0]!.args as { uploadId: string }).uploadId;
    expect((await hosted(id)).status).toBe(200);

    await r.type("/save nope");
    await r.press(KEYS.enter);
    await r.waitFor("No file named nope");

    await r.type("/save BIG");
    await r.press(KEYS.enter);
    await r.waitFor("big data (2).bin");
    expect((await readFile(join(dir, "big data (2).bin"))).equals(bytes)).toBe(
      true,
    );
    expect((await readFile(join(dir, "big data.bin"))).equals(bytes)).toBe(
      true,
    );
  });

  it("takes back from the host what was never sent when eta ends", async () => {
    const dir = await tempDir("eta-tui-files-");
    await writeFile(join(dir, "draft.txt"), "not sent");
    await startedIn(dir);
    const { r, conversationId } = await opened();
    const calls = recordCalls(r.wire);
    await r.type("/attach draft.txt");
    await r.press(KEYS.enter);
    await r.waitFor("+ draft.txt (0 KB)");
    const id = (
      calls.find((c) => c.action === "attach")!.args as { uploadId: string }
    ).uploadId;
    await r.controller.stop();
    await realDelay(1_000);
    await withHostWire(
      r.host,
      async (wire) => {
        const { removed } = await wire.call<{ removed: boolean }>(
          "conversations",
          "unattach",
          { conversationId, attachmentId: id },
        );
        expect(removed).toBe(false);
      },
      TOKEN,
    );
  });
});
