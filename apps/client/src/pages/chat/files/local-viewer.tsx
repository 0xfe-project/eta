import type { Layout } from "../../../components";
import { Lightbox } from "../../../components/picture-viewer";
import { LocalFiles } from "../../../services/local-files";
import { ProjectFilePreview } from "./file-preview";

/** What a shown text's link or picture opened: the file preview, for a path on
 * the project's machine, or the lightbox, for a picture. Mounted once by the
 * app. */
export function LocalFileViewer(props: { layout: Layout }) {
  const files = LocalFiles();
  const opened = () => files?.opened();
  const path = () => {
    const open = opened();
    return open?.kind === "path" ? open : undefined;
  };
  return (
    <>
      <If when={path()}>
        {(open) => (
          <ProjectFilePreview
            machine={{
              ...(open().projectId === undefined
                ? {}
                : { projectId: open().projectId }),
              ...(open().line === undefined ? {} : { line: open().line }),
            }}
            path={open().path}
            layout={props.layout}
            onClose={() => files?.close()}
          />
        )}
      </If>
      <Lightbox
        pictures={() => {
          const open = opened();
          return open?.kind === "picture" ? [open.picture] : [];
        }}
        index={() => (opened()?.kind === "picture" ? 0 : undefined)}
        onIndex={(index) => {
          if (index === undefined) files?.close();
        }}
      />
    </>
  );
}
