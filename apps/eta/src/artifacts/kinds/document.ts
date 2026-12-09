import { ArtifactError } from "../files";
import { kind } from "./kind";

/** The type actually served. Markdown opens as text, never as agent-authored markup. */
function contentType(path: string): string {
  const type = Bun.file(path.toLowerCase()).type;
  return type === "text/markdown" ? "text/plain; charset=utf-8" : type;
}

/** A selected document, optionally with resources staged alongside it in a delivery bundle. */
export const document = kind<{ entry: string }>({
  id: "document",
  viewer({ entry }) {
    const type = contentType(entry);
    if (/^text\/html\b/.test(type)) return "iframe";
    if (/^text\/plain\b|^image\/(?:png|jpeg|gif|webp)$/.test(type))
      return "inline";
    return "download";
  },
  prepare(files, entry) {
    if (typeof entry !== "string" || !files.some((file) => file.name === entry))
      throw new ArtifactError(
        "the selected document is missing from the deliverable",
      );
    return { entry };
  },
  entry: ({ entry }) => entry,
  async respond({ path, file }) {
    const name = file(path);
    if (!name) return new Response("not found", { status: 404 });
    const body = Bun.file(name);
    if (!(await body.exists()))
      return new Response("not found", { status: 404 });
    return new Response(body, {
      headers: { "content-type": contentType(path) },
    });
  },
});
