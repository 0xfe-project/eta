/**
 * Signed `/media/<capability>` video streaming, RFC 9110 Range handling, capability domain
 * separation, attachment `/media` endpoint, and project/machine video previews.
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
import {
  parseByteRange,
  signMediaCapability,
  verifyMediaCapability,
} from "../src/media";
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
  const uploadId = crypto.randomUUID();
  const result = (await w.client.call("conversations", "attach", {
    conversationId,
    uploadId,
    name,
    contentType,
    index: 0,
    last: true,
    data: Buffer.from(bytes).toString("base64"),
  })) as { attachment: AttachmentView | null };
  return result.attachment!;
}

describe("parseByteRange", () => {
  it("returns none when no Range header, unknown unit, or multi-range", () => {
    expect(parseByteRange(null, 100)).toEqual({ kind: "none" });
    expect(parseByteRange("", 100)).toEqual({ kind: "none" });
    expect(parseByteRange("items=0-5", 100)).toEqual({ kind: "none" });
    expect(parseByteRange("bytes=0-1, 4-5", 100)).toEqual({ kind: "none" });
  });

  it("parses closed, open-ended, clamped, and suffix byte ranges", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({
      kind: "range",
      start: 0,
      end: 9,
    });
    expect(parseByteRange("BYTES=10-", 100)).toEqual({
      kind: "range",
      start: 10,
      end: 99,
    });
    expect(parseByteRange("bytes=90-500", 100)).toEqual({
      kind: "range",
      start: 90,
      end: 99,
    });
    expect(parseByteRange("bytes=-12", 100)).toEqual({
      kind: "range",
      start: 88,
      end: 99,
    });
    expect(parseByteRange("bytes=-500", 100)).toEqual({
      kind: "range",
      start: 0,
      end: 99,
    });
  });

  it("rejects unsatisfiable and malformed ranges", () => {
    expect(parseByteRange("bytes=100-", 100)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=20-10", 100)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=-0", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=-", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=abc-def", 100)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=0-0", 0)).toEqual({ kind: "unsatisfiable" });
  });
});

describe("media capability signing and domain separation", () => {
  const key = randomBytes(32);

  it("verifies valid attachment and file capabilities until expiry", () => {
    const now = 1_700_000_000_000;
    const exp = now + 60_000;
    const attCap = signMediaCapability(
      key,
      { kind: "attachment", id: "att-1" },
      exp,
    );
    expect(verifyMediaCapability(key, attCap, now)).toEqual({
      target: { kind: "attachment", id: "att-1" },
      expiresAt: exp,
    });
    expect(verifyMediaCapability(key, attCap, exp + 1)).toBeUndefined();

    const fileCap = signMediaCapability(
      key,
      { kind: "file", machineId: "m-1", path: "/tmp/a.mp4", mime: "video/mp4" },
      exp,
    );
    expect(verifyMediaCapability(key, fileCap, now)).toEqual({
      target: {
        kind: "file",
        machineId: "m-1",
        path: "/tmp/a.mp4",
        mime: "video/mp4",
      },
      expiresAt: exp,
    });
  });

  it("rejects tampered tokens, wrong keys, disallowed MIME types, and artifact preview capabilities", () => {
    const now = 1_700_000_000_000;
    const exp = now + 60_000;
    const cap = signMediaCapability(
      key,
      { kind: "attachment", id: "att-1" },
      exp,
    );
    expect(verifyMediaCapability(randomBytes(32), cap, now)).toBeUndefined();
    expect(verifyMediaCapability(key, `${cap}x`, now)).toBeUndefined();
    expect(verifyMediaCapability(key, "not-a-cap", now)).toBeUndefined();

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

    // Domain separation: artifact capabilities never verify as media capabilities and vice versa.
    const artifactCap = signArtifact(key, "ver-1", exp);
    expect(verifyMediaCapability(key, artifactCap, now)).toBeUndefined();
    expect(verifyArtifact(key, cap, now)).toBeUndefined();
  });
});

describe("attachment video streaming & Range support", () => {
  it("mints /media/<capability> for video attachments, rejects non-videos, and streams 200/206/416/HEAD", async () => {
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

    // Non-video attachments return 404 from /attachments/<id>/media.
    expect((await fetch(`${origin}/attachments/${text.id}/media`)).status).toBe(
      404,
    );

    const mediaRes = await fetch(`${origin}/attachments/${video.id}/media`);
    expect(mediaRes.status).toBe(200);
    const media = (await mediaRes.json()) as AttachmentMediaResponse;
    expect(media.mime).toBe("video/mp4");
    expect(media.url).toMatch(/^\/media\/[^/]+$/);
    expect(media.expiresAt).toBeGreaterThan(Date.now());

    // Full 200 response with security headers and Accept-Ranges.
    const full = await fetch(`${origin}${media.url}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-length")).toBe(
      String(videoBytes.byteLength),
    );
    expect(full.headers.get("content-security-policy")).toBe("sandbox");
    expect(full.headers.get("x-content-type-options")).toBe("nosniff");
    expect(full.headers.get("referrer-policy")).toBe("no-referrer");
    expect(Buffer.from(await full.arrayBuffer())).toEqual(videoBytes);

    // HEAD returns headers with empty body.
    const head = await fetch(`${origin}${media.url}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(
      String(videoBytes.byteLength),
    );
    expect((await head.arrayBuffer()).byteLength).toBe(0);

    // 206 Partial Content for explicit, open-ended, and suffix ranges.
    const slice = await fetch(`${origin}${media.url}`, {
      headers: { range: "bytes=10-19" },
    });
    expect(slice.status).toBe(206);
    expect(slice.headers.get("content-range")).toBe(
      `bytes 10-19/${videoBytes.byteLength}`,
    );
    expect(slice.headers.get("content-length")).toBe("10");
    expect(Buffer.from(await slice.arrayBuffer())).toEqual(
      videoBytes.subarray(10, 20),
    );

    const suffix = await fetch(`${origin}${media.url}`, {
      headers: { range: "bytes=-6" },
    });
    expect(suffix.status).toBe(206);
    expect(Buffer.from(await suffix.arrayBuffer())).toEqual(
      videoBytes.subarray(videoBytes.byteLength - 6),
    );

    // 416 Range Not Satisfiable.
    const oob = await fetch(`${origin}${media.url}`, {
      headers: { range: "bytes=99999-" },
    });
    expect(oob.status).toBe(416);
    expect(oob.headers.get("content-range")).toBe(
      `bytes */${videoBytes.byteLength}`,
    );

    // Direct /attachments/<id> also supports Range streaming.
    const rawSlice = await fetch(`${origin}/attachments/${video.id}`, {
      headers: { range: "bytes=0-9" },
    });
    expect(rawSlice.status).toBe(206);
    expect(rawSlice.headers.get("accept-ranges")).toBe("bytes");
    expect(rawSlice.headers.get("content-range")).toBe(
      `bytes 0-9/${videoBytes.byteLength}`,
    );
    expect(Buffer.from(await rawSlice.arrayBuffer())).toEqual(
      videoBytes.subarray(0, 10),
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
    const uploadId = crypto.randomUUID();
    const { attachment: video } = (await client.call(
      "conversations",
      "attach",
      {
        conversationId: conversation.id,
        uploadId,
        name: "gated.mp4",
        contentType: "video/mp4",
        index: 0,
        last: true,
        data: bytes.toString("base64"),
      },
    )) as { attachment: AttachmentView };
    const origin = `http://127.0.0.1:${host.port}`;

    // Without auth, /attachments/<id>/media is 401.
    expect(
      (await fetch(`${origin}/attachments/${video.id}/media`)).status,
    ).toBe(401);

    // With Bearer auth, /attachments/<id>/media mints a capability URL.
    const minted = (await (
      await fetch(`${origin}/attachments/${video.id}/media`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as AttachmentMediaResponse;

    // /media/<cap> streams WITHOUT any auth header or cookie.
    const streamed = await fetch(`${origin}${minted.url}`, {
      headers: { range: "bytes=0-7" },
    });
    expect(streamed.status).toBe(206);
    expect(Buffer.from(await streamed.arrayBuffer())).toEqual(
      bytes.subarray(0, 8),
    );

    // Forged /media/<bad> returns 404 (not 401).
    expect((await fetch(`${origin}/media/forged.sig`)).status).toBe(404);
    client.close();
  });
});

describe("project & machine video file previews", () => {
  it("returns kind: video for project videos, streams via Range, and preserves symlink containment", async () => {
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
    expect(res.url).toMatch(/^\/media\/[^/]+$/);
    expect(res.expiresAt).toBeGreaterThan(Date.now());

    // Stream a byte range from the signed URL.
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

    // projects.readPath also returns kind: video with canonical absolute path.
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
    const head = await fetch(`${origin}${res.url}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("video/webm");
    expect(head.headers.get("content-length")).toBe(String(bytes.byteLength));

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
