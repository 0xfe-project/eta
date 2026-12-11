import { mount, signal, View } from "nsh";
import { Button, Label, Markdown } from "../../src/components";
import { LocalFileViewer } from "../../src/pages/chat/files/local-viewer";
import { createHost, Host } from "../../src/services/host";
import { createLocalFiles, LocalFiles } from "../../src/services/local-files";

function Fixture() {
  const host = createHost();
  const files = createLocalFiles();
  const reads = signal(0);
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({ ...state, status: "open", ops: [] }));
  host.call = async <T,>(_target: string, action: string, args?: unknown) => {
    reads.update((n) => n + 1);
    if (!host.can(`projects.${action}`))
      throw new Error(`unknown op: projects.${action}`);
    const { path } = args as { path: string };
    return {
      machine: { id: "primary", name: "workstation" },
      path,
      kind: "image",
      mime: "image/png",
      size: 70,
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    } as T;
  };
  return (
    <Host.Provider value={host}>
      <LocalFiles.Provider value={files}>
        <View>
          <Markdown
            value={"[Open file](./demo.png)\n\n![Thumbnail](./demo.png)"}
          />
          <Label>Reads: {reads()}</Label>
          <Button
            label="Connect updated host"
            onPress={() =>
              host.state.update((state) => ({
                ...state,
                ops: ["projects.readPath"],
              }))
            }
          />
          <LocalFileViewer layout="desktop" />
        </View>
      </LocalFiles.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
