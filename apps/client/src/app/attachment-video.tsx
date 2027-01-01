import type { AttachmentView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { cleanup, platform, signal, Video, View, windowSize } from "nsh";
import { useQuery } from "tanstack-query-nsh";
import { attachmentsApi } from "../api/domains/attachments";
import { useTransport } from "../api/transport";
import { uiText } from "../i18n";
import { Modal as NextModal } from "../next/ui/modal";
import { AttachmentFiles } from "../services/attachment-files";
import { fill, light } from "../shared/theme";
import { space } from "../shared/tokens";
import { Button, Label, Modal } from "../ui";
import { createFileSaver } from "./artifact-file-saver";

const playerWidth = 896;
const playerHeight = 560;

function VideoPlayer(props: { src: string; onError: () => void }) {
  return (
    <Video
      testID="attachment-video-player"
      src={props.src}
      controls
      paused
      onError={props.onError}
      style={{ ...fill, backgroundColor: light.ink, objectFit: "contain" }}
    />
  );
}

// Fallback for older hosts without signed `/media/<capability>` streaming:
// download bytes into a local blob/temp file since `<Video>` cannot send Bearer auth.
function VideoBytesSource(props: {
  bytes: Uint8Array;
  mime: string;
  onError: () => void;
}) {
  if (platform.os === "web") {
    const url = URL.createObjectURL(
      new Blob([props.bytes as Uint8Array<ArrayBuffer>], { type: props.mime }),
    );
    cleanup(() => URL.revokeObjectURL(url));
    return <VideoPlayer src={url} onError={props.onError} />;
  }
  const temp = createFileSaver({ temporary: true });
  const ext =
    props.mime === "video/quicktime"
      ? "mov"
      : props.mime === "video/x-matroska"
        ? "mkv"
        : props.mime.split("/")[1];
  void temp.save(props.bytes, `video.${ext}`, props.mime).catch(props.onError);
  return (
    <>
      {temp.writer()}
      <If when={temp.savedPath()} else={<Label>{uiText("downloading")}</Label>}>
        {(src) => <VideoPlayer src={src()} onError={props.onError} />}
      </If>
    </>
  );
}

function VideoDialog(props: {
  file: AttachmentView;
  mime: string;
  next: boolean;
}) {
  const files = AttachmentFiles()!;
  const transport = useTransport();
  const query = useQuery(() =>
    attachmentsApi.queries.video(transport, props.file.id),
  );
  const failed = signal(false);
  let anchor: ViewRef | undefined;
  const download = (
    <Button
      label={uiText("download")}
      icon="download"
      tone="ghost"
      busy={files.busy() === props.file.id}
      controlRef={(node) => {
        anchor = node;
      }}
      onPress={() => void files.save(props.file, anchor)}
    />
  );
  const body = (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If
        when={failed() || query.isError()}
        else={
          <If
            when={query.data()}
            else={<Label tone="muted">{uiText("downloading")}</Label>}
          >
            {(source) => (
              <If
                when={source().kind === "stream" ? source() : undefined}
                else={
                  <VideoBytesSource
                    bytes={
                      (
                        source() as Extract<
                          ReturnType<typeof source>,
                          { kind: "bytes" }
                        >
                      ).bytes
                    }
                    mime={props.mime}
                    onError={() => failed.set(true)}
                  />
                }
              >
                {(stream) => (
                  <VideoPlayer
                    src={
                      (
                        stream() as Extract<
                          ReturnType<typeof source>,
                          { kind: "stream" }
                        >
                      ).url
                    }
                    onError={() => failed.set(true)}
                  />
                )}
              </If>
            )}
          </If>
        }
      >
        <Label tone="muted" style={{ padding: space[16] }}>
          {uiText("videoFailed")}
        </Label>
      </If>
    </View>
  );
  const height = () =>
    Math.min(
      playerHeight,
      windowSize().height - space[64],
      (windowSize().width * 9) / 16 + space[64],
    );
  const shared = {
    testID: "attachment-video",
    title: props.file.name,
    width: playerWidth,
    headerActions: download,
    onClose: files.closeVideo,
  };
  return props.next ? (
    <NextModal
      {...shared}
      panelStyle={{ height: height() }}
      scroll={false}
      flush
    >
      {body}
    </NextModal>
  ) : (
    <Modal {...shared} height={height()}>
      {body}
    </Modal>
  );
}

/** One active player above the timeline, independent of virtualized rows. */
export function AttachmentVideo(props: { next: boolean }) {
  const files = AttachmentFiles()!;
  return (
    <If when={files.video()}>
      {(video) => (
        <VideoDialog
          file={video().file}
          mime={video().mime}
          next={props.next}
        />
      )}
    </If>
  );
}
