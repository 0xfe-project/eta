import type { ViewRef, WebViewDownload, WebViewRef } from "nsh";
import type {
  ArtifactFileExtension,
  SavedFile,
} from "../shared/artifact-preview";
import {
  exists,
  mkdir,
  readdir,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "fs/promises";
import { homedir } from "os";
import { cleanup, platform, signal, WebView } from "nsh";
import { namedDownloadDir } from "../pages/chat/artifacts/system-downloads";
import { artifactFilename } from "../shared/artifact-preview";
import { randomUUID } from "../shared/random-uuid";
import { shareAvailable, showShare } from "../shared/system-share";

// NSH expands these placeholders when its file and share APIs access app storage and the home directory.
const exportsDirectory = `\${dataDir}/artifact-exports`;
const downloadDirectory = `\${dataDir}/downloads`;
const homeFolder = `\${homeDir}`;
const directWriteLimit = 8 * 1024 * 1024;
const chunkSize = 128 * 1024;
const transferPage = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><script>
const parts = [];
addEventListener("message", event => {
  const {data, name, mime} = JSON.parse(event.data);
  if (data) {
    const chunk = atob(data);
    parts.push(Uint8Array.from(chunk, char => char.charCodeAt(0)));
    window.nsh.postMessage("next");
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(parts, {type:mime}));
  parts.length = 0;
  link.download = name;
  document.body.append(link);
  link.click();
});
</script><body></body>`;

async function removeExport(directory: string) {
  for (const name of await readdir(directory))
    await unlink(`${directory}/${name}`);
  await rmdir(directory);
}

async function expireTemporaryExports() {
  // Android returns as soon as a receiving app is selected. Keep its URI valid
  // while that app reads the file. Also retire previews left behind on a crash.
  for (const entry of await readdir(exportsDirectory, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory() || !/^(?:share|preview)-/.test(entry.name))
      continue;
    const directory = `${exportsDirectory}/${entry.name}`;
    if ((await stat(directory)).mtimeMs < Date.now() - 86400000)
      await removeExport(directory);
  }
}

/** The first of `name`, `name (1).ext`, `name (2).ext`, … that is free in `folder`. */
async function freeDownloadName(folder: string, name: string) {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  let candidate = name;
  for (let n = 1; await exists(`${folder}/${candidate}`); n++)
    candidate = `${stem} (${n})${extension}`;
  return candidate;
}

/**
 * The desktop's Downloads folder: `write` is how the app names it to NSH's file APIs (under
 * `${homeDir}`, the only part of the disk `nsh.json` lets it write), `shown` is its real path.
 * `write` is missing when the folder lies outside the home directory.
 */
interface DownloadsFolder {
  write?: string;
  shown: string;
  separator: string;
}

/**
 * Resolves the system's Downloads folder: the one the platform names (XDG `user-dirs.dirs` on
 * Linux, the Known Folder on Windows, `~/Downloads` on macOS), else `~/Downloads`.
 */
async function downloadsFolder(): Promise<DownloadsFolder> {
  const windows = platform.os === "windows";
  const separator = windows ? "\\" : "/";
  const home = homedir().replace(/[\\/]+$/, "");
  const named = await namedDownloadDir();
  if (!named)
    return {
      write: `${homeFolder}/Downloads`,
      shown: `${home}${separator}Downloads`,
      separator,
    };
  const shown = named.replace(/[\\/]+$/, "");
  // Windows paths compare without case and with either slash.
  const key = (path: string) =>
    windows ? path.replace(/\//g, "\\").toLowerCase() : path;
  const inside =
    key(shown) === key(home) || key(shown).startsWith(key(home + separator));
  if (!inside) return { shown, separator };
  const rest = shown.slice(home.length).replace(/\\/g, "/");
  return { write: `${homeFolder}${rest}`, shown, separator };
}

interface Transfer {
  bytes: Uint8Array;
  name: string;
  mime: string;
  destination: string;
  resolve: () => void;
  reject: (cause: Error) => void;
  closed: boolean;
  finalizing?: Promise<void>;
}

async function finishDownload(job: Transfer, id: string) {
  const directory = `${downloadDirectory}/${id}`;
  const source = `${directory}/${job.name}`;
  try {
    if ((await stat(source)).size !== job.bytes.length)
      throw new Error("Incomplete download.");
    if (job.closed) {
      await unlink(source);
      return;
    }
    await rename(source, job.destination);
    job.resolve();
  } catch (error) {
    await unlink(source).catch(() => {});
    job.reject(error instanceof Error ? error : new Error(String(error)));
  } finally {
    await rmdir(directory).catch(() => {});
  }
}

// NSH's direct file writer accepts up to 8 MiB. Its WebView download writes
// larger files through the platform, from a Blob owned by this local page.
function FileTransfer(props: { job: Transfer }) {
  let page: WebViewRef | undefined;
  let closed = false;
  let started = false;
  let timeout: ReturnType<typeof setTimeout>;
  function deadline() {
    clearTimeout(timeout);
    timeout = setTimeout(
      () => props.job.reject(new Error("File download timed out.")),
      60000,
    );
  }
  deadline();
  cleanup(() => {
    closed = true;
    clearTimeout(timeout);
  });
  let offset = 0;
  function writeNext() {
    if (!page || closed || props.job.closed) return;
    deadline();
    const { bytes, name, mime } = props.job;
    if (offset === bytes.length) {
      page.postMessage(JSON.stringify({ name, mime }));
      return;
    }
    const chunk = bytes.subarray(offset, offset + chunkSize);
    offset += chunk.length;
    page.postMessage(
      JSON.stringify({ data: Buffer.from(chunk).toString("base64") }),
    );
  }
  function received(event: WebViewDownload) {
    const job = props.job;
    if (closed || job.closed || job.finalizing) return;
    if (event.state === "started") {
      deadline();
      return;
    }
    if (event.state !== "finished") {
      job.reject(new Error(event.message || "File download was interrupted."));
      return;
    }
    if (!/^[\w-]+$/.test(event.id) || event.filename !== job.name) {
      job.reject(new Error("Unexpected download filename."));
      return;
    }
    job.finalizing = finishDownload(job, event.id);
  }
  return (
    <WebView
      html={transferPage}
      baseUrl="https://eta-export.invalid/"
      incognito
      ref={(ref) => {
        page = ref;
      }}
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        width: 1,
        height: 1,
        opacity: 0,
        pointerEvents: "none",
      }}
      onLoad={() => {
        if (!started) {
          started = true;
          writeNext();
        }
      }}
      onMessage={({ data }) => {
        if (data === "next") writeNext();
      }}
      onDownload={received}
      onError={(error) => props.job.reject(new Error(error.message))}
    />
  );
}

/**
 * Saves files the app holds: on a desktop into the system's Downloads folder, under a free name
 * (through the share sheet when that folder is outside the home directory); elsewhere through the
 * share sheet where there is one, else into the app's storage. `save` resolves with
 * where the file went (`savedPath` holds its path too); files over NSH's direct write limit go
 * through a WebView download (`writer` mounts it). One file at a time.
 */
export function createFileSaver(options: { temporary?: boolean } = {}) {
  const transfer = signal<Transfer | undefined>(undefined);
  const savedPath = signal("");
  let temporaryDirectory: string | undefined;
  let active = false;
  let closed = false;
  cleanup(() => {
    closed = true;
    if (temporaryDirectory)
      void removeExport(temporaryDirectory).catch(() => {});
    const job = transfer();
    if (job) {
      job.closed = true;
      job.reject(new Error("Export closed."));
    }
  });
  async function save(
    bytes: Uint8Array,
    name: string,
    mime: string,
    request?: AbortSignal,
    anchor?: ViewRef | null,
  ): Promise<SavedFile | undefined> {
    if (closed || active)
      throw new Error("Another file export is in progress.");
    active = true;
    savedPath.set("");
    const id = randomUUID();
    let directory: string | undefined;
    // A file written into the Downloads folder, removed alone if the save does not finish.
    let download: string | undefined;
    let folder: DownloadsFolder | undefined;
    let keep = false;
    let job: Transfer | undefined;
    const stopped = () => closed || request?.aborted;
    const cancel = () => {
      if (job) {
        job.closed = true;
        job.reject(new Error("Export cancelled."));
      }
    };
    request?.addEventListener("abort", cancel);
    const write = async (path: string) => {
      if (bytes.length <= directWriteLimit) await writeFile(path, bytes);
      else
        await new Promise<void>((resolve, reject) => {
          job = {
            bytes,
            name,
            mime,
            destination: path,
            closed: false,
            resolve,
            reject,
          };
          transfer.set(job);
        });
      transfer.set(undefined);
    };
    try {
      if (stopped()) return;
      // A native media player needs a local path. Keep the copy private to
      // this viewer and reuse the large-file writer above the direct limit.
      if (options.temporary) {
        // eslint-disable-next-line node/prefer-global/process
        const dataDir = globalThis.process?.dataDir;
        if (!dataDir)
          throw new Error("No local file destination is available.");
        directory = `${exportsDirectory}/preview-${id}`;
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await expireTemporaryExports().catch(() => {});
        if (stopped()) return;
        await write(`${directory}/${name}`);
        if (stopped()) return;
        const path = `${dataDir}/artifact-exports/preview-${id}/${name}`;
        temporaryDirectory = directory;
        savedPath.set(path);
        keep = true;
        return { path, name, downloads: false };
      }
      if (platform.os === "web") {
        const browser = globalThis as {
          document?: {
            createElement: (tag: string) => {
              href: string;
              download: string;
              click: () => void;
              remove: () => void;
            };
            body?: {
              appendChild: (node: unknown) => void;
            };
          };
        };
        if (browser.document && typeof URL.createObjectURL === "function") {
          const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
            type: mime || "application/octet-stream",
          });
          const href = URL.createObjectURL(blob);
          const link = browser.document.createElement("a");
          link.href = href;
          link.download = name;
          browser.document.body?.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(href), 1000);
          return { path: "", name, downloads: false };
        }
      }
      if (
        platform.os === "macos" ||
        platform.os === "windows" ||
        platform.os === "linux"
      ) {
        folder = await downloadsFolder();
        if (stopped()) return;
        // Outside the home directory the app may not write: the share sheet saves it instead.
        if (folder.write) {
          await mkdir(folder.write, { recursive: true });
          const saved = await freeDownloadName(folder.write, name);
          if (stopped()) return;
          download = `${folder.write}/${saved}`;
          await write(download);
          if (stopped()) return;
          const path = `${folder.shown}${folder.separator}${saved}`;
          savedPath.set(path);
          keep = true;
          return { path, name: saved, downloads: true };
        }
      }
      const sharing = await shareAvailable();
      if (stopped()) return;
      directory = `${exportsDirectory}/${sharing ? "share-" : ""}${id}`;
      const path = `${directory}/${name}`;
      await mkdir(directory, { recursive: true });
      if (platform.os === "android")
        await expireTemporaryExports().catch(() => {});
      if (stopped()) return;
      await write(path);
      if (stopped()) return;
      if (sharing) {
        const result = await showShare({ title: name, files: [path], anchor });
        keep = platform.os === "android" && result.action === "shared";
        if (folder)
          return { path: "", name, downloads: false, outside: folder.shown };
      } else {
        // NSH exposes the storage directory on the VM global.
        // eslint-disable-next-line node/prefer-global/process
        const dataDir = globalThis.process?.dataDir;
        if (!dataDir)
          throw new Error("No local file destination is available.");
        const path = `${dataDir}/artifact-exports/${id}/${name}`;
        savedPath.set(path);
        keep = true;
        return { path, name, downloads: false, outside: folder?.shown };
      }
    } finally {
      request?.removeEventListener("abort", cancel);
      if (job) job.closed = true;
      transfer.set(undefined);
      // A native rename already in flight can still create the destination after an abort.
      await job?.finalizing;
      if (!keep && directory) await removeExport(directory).catch(() => {});
      if (!keep && download) await unlink(download).catch(() => {});
      active = false;
    }
  }
  const writer = () => (
    <If when={transfer()}>{(job) => <FileTransfer job={job()} />}</If>
  );
  return { save, writer, savedPath };
}

/** An artifact's export (PDF, ZIP) saved as `<title>-v<version>.<extension>`. */
export function createArtifactFileSaver() {
  const saver = createFileSaver();
  return {
    ...saver,
    save: (
      bytes: Uint8Array,
      title: string,
      version: number,
      extension: ArtifactFileExtension,
      request?: AbortSignal,
      anchor?: ViewRef | null,
    ) =>
      saver.save(
        bytes,
        artifactFilename(title, version, extension),
        extension === "pdf" ? "application/pdf" : "application/zip",
        request,
        anchor,
      ),
  };
}
