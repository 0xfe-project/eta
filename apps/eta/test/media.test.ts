/**
 * Signed `/media/<capability>` video streaming, capability domain separation, attachment `/media`
 * auth/exemption, and project/machine video previews.
 */
import type {
  AttachmentMediaResponse,
  AttachmentView,
  ProjectResults,
} from "@eta/client-contracts";
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  sign as signArtifact,
  verify as verifyArtifact,
} from "../src/artifacts/capability";
import { signMediaCapability, verifyMediaCapability } from "../src/media";
import { connect } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { remoteWorld } from "./support/remote";
import { world } from "./support/world";

async function upload(
  w: World,
  conversationId: string,
  bytes: Uint8Array,
  name: string,
  contentType: string,
): Promise<AttachmentView> {
  const result = (await w.client.call("conversations", "attach", {
    conversationId,
    uploadId: crypto.randomUUID(),
    name,
    contentType,
    index: 0,
    last: true,
    data: Buffer.from(bytes).toString("base64"),
  })) as { attachment: AttachmentView | null };
  return result.attachment!;
}

describe("media capabilities", () => {
  it("enforces expiry, allowlisted MIME types, and domain separation from artifact capabilities", () => {
    const key = randomBytes(32);
    const now = 1_700_000_000_000;
    const exp = now + 60_000;

    const cap = signMediaCapability(
      key,
      { kind: "attachment", id: "att-1" },
      exp,
    );
    expect(verifyMediaCapability(key, cap, now)).toEqual({
      target: { kind: "attachment", id: "att-1" },
      expiresAt: exp,
    });
    expect(verifyMediaCapability(key, cap, exp + 1)).toBeUndefined();
    expect(verifyMediaCapability(randomBytes(32), cap, now)).toBeUndefined();

    // Disallowed MIME type is rejected even if signed with the right key.
    const htmlCap = signMediaCapability(
      key,
      {
        kind: "file",
        machineId: "m-1",
        path: "/tmp/evil.html",
        mime: "text/html",
      },
      exp,
    );
    expect(verifyMediaCapability(key, htmlCap, now)).toBeUndefined();

    // Artifact preview capabilities never verify as media capabilities and vice versa.
    const artifactCap = signArtifact(key, "ver-1", exp);
    expect(verifyMediaCapability(key, artifactCap, now)).toBeUndefined();
    expect(verifyArtifact(key, cap, now)).toBeUndefined();
  });
});

describe("attachment video streaming", () => {
  it("mints /media/<capability> only for video attachments and streams with security headers & Range", async () => {
    const w = await world();
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    const videoBytes = Buffer.from(
      "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
    );
    const video = await upload(
      w,
      group.id,
      videoBytes,
      "clip.mp4",
      "video/mp4",
    );
    const text = await upload(
      w,
      group.id,
      Buffer.from("hello"),
      "notes.txt",
      "text/plain",
    );
    const origin = `http://127.0.0.1:${w.host.port}`;

    expect((await fetch(`${origin}/attachments/${text.id}/media`)).status).toBe(
      404,
    );

    const mediaRes = await fetch(`${origin}/attachments/${video.id}/media`);
    expect(mediaRes.status).toBe(200);
    const media = (await mediaRes.json()) as AttachmentMediaResponse;
    expect(media.mime).toBe("video/mp4");
    expect(media.url).toMatch(/^\/media\/[^/]+$/);

    const slice = await fetch(`${origin}${media.url}`, {
      headers: { range: "bytes=10-19" },
    });
    expect(slice.status).toBe(206);
    expect(slice.headers.get("content-type")).toBe("video/mp4");
    expect(slice.headers.get("accept-ranges")).toBe("bytes");
    expect(slice.headers.get("content-range")).toBe(
      `bytes 10-19/${videoBytes.byteLength}`,
    );
    expect(slice.headers.get("content-security-policy")).toBe("sandbox");
    expect(slice.headers.get("x-content-type-options")).toBe("nosniff");
    expect(slice.headers.get("referrer-policy")).toBe("no-referrer");
    expect(Buffer.from(await slice.arrayBuffer())).toEqual(
      videoBytes.subarray(10, 20),
    );
  });

  it("exempts /media/<capability> from the token gate while keeping /attachments/<id>/media gated", async () => {
    const tokenPath = join(await tempDir("eta-media-token-"), "token");
    const token = "media-streaming-secret-token";
    await writeFile(tokenPath, `${token}\n`, { mode: 0o600 });
    const host = await testHost({ tokenFile: tokenPath });
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`, {
      authorization: `Bearer ${token}`,
    });
    await client.hello();
    const { agent } = (await client.call("agents", "create", {
      name: "Ada",
      model: "fake:fake-model",
    })) as { agent: { id: string } };
    const dir = await tempDir("eta-media-gated-proj-");
    const { project } = (await client.call("projects", "create", {
      path: dir,
    })) as { project: { id: string } };
    const { conversation } = (await client.call("conversations", "create", {
      projectId: project.id,
      agentIds: [agent.id],
    })) as { conversation: { id: string } };
    const bytes = Buffer.from("ftypmp42-gated-video-data");
    const { attachment: video } = (await client.call(
      "conversations",
      "attach",
      {
        conversationId: conversation.id,
        uploadId: crypto.randomUUID(),
        name: "gated.mp4",
        contentType: "video/mp4",
        index: 0,
        last: true,
        data: bytes.toString("base64"),
      },
    )) as { attachment: AttachmentView };
    const origin = `http://127.0.0.1:${host.port}`;

    expect(
      (await fetch(`${origin}/attachments/${video.id}/media`)).status,
    ).toBe(401);

    const minted = (await (
      await fetch(`${origin}/attachments/${video.id}/media`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as AttachmentMediaResponse;

    const streamed = await fetch(`${origin}${minted.url}`, {
      headers: { range: "bytes=0-7" },
    });
    expect(streamed.status).toBe(206);
    expect(Buffer.from(await streamed.arrayBuffer())).toEqual(
      bytes.subarray(0, 8),
    );
    expect((await fetch(`${origin}/media/forged.sig`)).status).toBe(404);
    client.close();
  });
});

describe("project & machine video file previews", () => {
  it("returns kind: video for project & machine paths, streams via Range, and preserves symlink containment", async () => {
    const dir = await tempDir("eta-video-proj-");
    const outside = await tempDir("eta-video-out-");
    const bytes = Buffer.from("0000ftypisom-project-video-payload");
    await mkdir(join(dir, "media"), { recursive: true });
    await writeFile(join(dir, "media", "demo.mp4"), bytes);
    await writeFile(join(outside, "secret.mp4"), Buffer.from("secret-video"));

    let symlinkCreated = false;
    try {
      await symlink(
        join(outside, "secret.mp4"),
        join(dir, "escape.mp4"),
        "file",
      );
      symlinkCreated = true;
    } catch {
      // Windows without symlink privilege
    }

    const w = await world();
    const project = await w.project({ path: dir });
    const origin = `http://127.0.0.1:${w.host.port}`;

    const res = (await w.client.call("projects", "readFile", {
      projectId: project.id,
      path: "media/demo.mp4",
    })) as ProjectResults["readFile"];
    expect(res).toMatchObject({
      kind: "video",
      path: "media/demo.mp4",
      size: bytes.byteLength,
      mime: "video/mp4",
    });
    if (res.kind !== "video") throw new Error("expected video");

    const partial = await fetch(`${origin}${res.url}`, {
      headers: { range: "bytes=4-11" },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-type")).toBe("video/mp4");
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(
      bytes.subarray(4, 12),
    );

    if (symlinkCreated) {
      await expect(
        w.client.call("projects", "readFile", {
          projectId: project.id,
          path: "escape.mp4",
        }),
      ).rejects.toThrow(/outside the project/);
    }

    const absRes = (await w.client.call("projects", "readPath", {
      projectId: project.id,
      path: "media/demo.mp4",
    })) as ProjectResults["readPath"];
    expect(absRes).toMatchObject({
      kind: "video",
      path: join(await realpath(dir), "media", "demo.mp4"),
      size: bytes.byteLength,
      mime: "video/mp4",
    });
    if (absRes.kind !== "video") throw new Error("expected video");
    const streamed = await fetch(`${origin}${absRes.url}`);
    expect(streamed.status).toBe(200);
    expect(Buffer.from(await streamed.arrayBuffer())).toEqual(bytes);
  });

  it("streams remote daemon video files with Range support", async () => {
    const r = await remoteWorld();
    const bytes = Buffer.from("remote-daemon-webm-stream-bytes-0123456789");
    await writeFile(join(r.dir, "capture.webm"), bytes);

    const res = (await r.client.call("projects", "readFile", {
      projectId: r.remoteProject.id,
      path: "capture.webm",
    })) as ProjectResults["readFile"];
    expect(res).toMatchObject({
      kind: "video",
      path: "capture.webm",
      size: bytes.byteLength,
      mime: "video/webm",
    });
    if (res.kind !== "video") throw new Error("expected video");

    const origin = `http://127.0.0.1:${r.host.port}`;
    const range = await fetch(`${origin}${res.url}`, {
      headers: { range: "bytes=7-17" },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get("content-range")).toBe(
      `bytes 7-17/${bytes.byteLength}`,
    );
    expect(Buffer.from(await range.arrayBuffer())).toEqual(
      bytes.subarray(7, 18),
    );
  });
});
