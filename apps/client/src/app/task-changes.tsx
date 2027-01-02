import type { BoardTaskDetail, TaskChanges } from "@eta/client-contracts";
import { effect, signal, View, windowSize } from "nsh";
import { usePrimitive } from "nsh-ui-sdk";
import { createLayerStack } from "nsh-ui-sdk/behaviors";
import { dialog } from "nsh-ui-sdk/primitives";
import { DiffView } from "nsh/base";
import { useQuery } from "tanstack-query-nsh";
import { tasksApi } from "../api/domains/tasks";
import { useTransport } from "../api/transport";
import { SmoothScroll } from "../components/smooth-scroll";
import { uiText } from "../i18n";
import { Modal as NextModal } from "../next/ui/modal";
import { useHost } from "../services/host";
import {
  colors,
  focusRing,
  Fonts,
  grow,
  monoFontFamily,
  row,
  Screen,
  textFaces,
} from "../shared/theme";
import { control, space, weight } from "../shared/tokens";
import { Button, Label, Modal } from "../ui";

type ChangedFile = TaskChanges["files"][number];

const reviewWidth = 880;
const reviewHeight = 640;

export function TaskChangesButton(props: {
  task: BoardTaskDetail | undefined;
  next?: boolean;
}) {
  const host = useHost();
  const reviewed = signal<BoardTaskDetail>();
  // Each skin's Modal registers on the app dismissal stack.
  const viewer = usePrimitive(dialog, {
    stack: createLayerStack(),
    onOpenChange(open) {
      if (!open) reviewed.set(undefined);
    },
  });
  const available = () =>
    host.can("tasks.changes") && props.task?.workspace.canViewChanges === true;
  // Keep the selection bound to the task that opened the dialog, even while
  // the parent advances to another task during a query.
  effect(() => {
    const task = reviewed();
    if (
      task &&
      (!available() ||
        task.id !== props.task?.id ||
        task.workspace.mode !== props.task.workspace.mode ||
        task.workspace.adapter !== props.task.workspace.adapter ||
        task.workspace.path !== props.task.workspace.path)
    )
      viewer.api.close();
  });
  return (
    <If when={available()}>
      <Button
        testID="task-view-changes"
        label={uiText("taskViewChanges")}
        style={{ alignSelf: "flex-start" }}
        onPress={() => {
          reviewed.set(props.task);
          viewer.api.open();
        }}
      />
      <If when={viewer.state().open ? reviewed() : undefined}>
        {(task) => (
          <ChangesDialog
            task={task()}
            next={!!props.next}
            onClose={() => viewer.api.close()}
          />
        )}
      </If>
    </If>
  );
}

function ChangesDialog(props: {
  task: BoardTaskDetail;
  next: boolean;
  onClose: () => void;
}) {
  const transport = useTransport();
  const screen = Screen();
  const selected = signal<ChangedFile>();
  const query = useQuery(() =>
    tasksApi.queries.changes(transport, {
      taskId: props.task.id,
      ...selected(),
    }),
  );
  function back() {
    if (selected() === undefined) return false;
    selected.set(undefined);
    return true;
  }

  const body = (
    <View style={{ ...grow, gap: space[8], padding: space[16] }}>
      <If when={selected()}>
        <Button
          testID="task-changes-back"
          icon="back"
          tone="ghost"
          label={uiText("taskChangesBack")}
          onPress={back}
          style={{ alignSelf: "flex-start" }}
        />
      </If>
      <If
        when={query.isError()}
        else={
          <If
            when={query.data()}
            else={<Label tone="muted">{uiText("filesLoading")}</Label>}
          >
            {(data) => (
              <>
                <Label mono weight={weight.strong}>
                  {uiText("taskChangesBase", {
                    base:
                      data().base?.slice(0, 12) ??
                      uiText("taskChangesEmptyTree"),
                  })}
                </Label>
                <Label tone="muted">
                  {uiText(
                    data().scope === "task"
                      ? "taskChangesScope"
                      : data().scope === "workspace"
                        ? "taskChangesShared"
                        : "taskChangesLegacy",
                  )}
                </Label>
                <If
                  when={selected()}
                  else={
                    <ChangedFiles
                      changes={data()}
                      select={(file) => selected.set(file)}
                    />
                  }
                >
                  <If
                    when={data().patch}
                    else={
                      <Label tone="muted">{uiText("taskChangesGone")}</Label>
                    }
                  >
                    {(patch) => <FilePatch patch={patch()} />}
                  </If>
                </If>
              </>
            )}
          </If>
        }
      >
        <Label tone="warning">
          {uiText(
            props.task.workspace.mode === "local"
              ? "taskChangesSharedFailed"
              : "taskChangesFailed",
          )}
        </Label>
      </If>
    </View>
  );
  const shared = {
    testID: "task-changes-dialog",
    title: uiText(
      props.task.workspace.mode === "local"
        ? "taskWorkspaceChanges"
        : "taskChangesTitle",
    ),
    width: reviewWidth,
    headerActions: (
      <Button
        testID="task-changes-refresh"
        tone="ghost"
        label={uiText("filesRefresh")}
        icon="refresh"
        iconOnly
        onPress={() => void query.refetch()}
      />
    ),
    onEscape: back,
    onBack: back,
    onClose: props.onClose,
  };
  const height = () => Math.min(reviewHeight, windowSize().height - space[64]);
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
    <Modal
      {...shared}
      phone={screen() === "phone"}
      overPhoneNavigation
      height={height()}
    >
      {body}
    </Modal>
  );
}

function ChangedFiles(props: {
  changes: TaskChanges;
  select: (file: ChangedFile) => void;
}) {
  const c = colors();
  return (
    <SmoothScroll style={grow}>
      <If when={!props.changes.files.length}>
        <Label tone="muted">{uiText("taskChangesNone")}</Label>
      </If>
      <Each
        of={props.changes.files}
        key={(file) => `${file.status}:${file.path}`}
      >
        {(file) =>
          file().path.endsWith("/") ? (
            <Label mono tone="muted">
              {uiText("taskChangesNested", { path: file().path })}
            </Label>
          ) : (
            <View
              role="button"
              testID={`task-change-${file().status}-${file().path}`}
              accessibilityLabel={`${file().status} ${file().path}`}
              onPress={() => props.select(file())}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                minHeight: control.touch,
                gap: space[12],
                paddingHorizontal: space[8],
                cursor: "pointer",
              }}
            >
              <Label
                mono
                weight={weight.strong}
                tone={
                  file().status === "D"
                    ? "red"
                    : file().status === "M"
                      ? "blue"
                      : "green"
                }
              >
                {file().status}
              </Label>
              <Label mono style={{ flex: 1 }}>
                {file().path}
              </Label>
            </View>
          )
        }
      </Each>
      <If when={props.changes.truncated}>
        <Label tone="warning">{uiText("taskChangesPartial")}</Label>
      </If>
    </SmoothScroll>
  );
}

function FilePatch(props: { patch: NonNullable<TaskChanges["patch"]> }) {
  const text = () => props.patch.text ?? "";
  const fonts = Fonts();
  const type = textFaces();
  const c = colors();
  return (
    <SmoothScroll style={grow}>
      <View style={{ gap: space[8] }}>
        <Label mono weight={weight.strong}>
          {props.patch.path}
        </Label>
        <If when={props.patch.truncated}>
          <Label tone="warning">{uiText("taskChangesPatchPartial")}</Label>
        </If>
        <If
          when={!props.patch.truncated && text().includes("\n@@ ")}
          else={
            <Label mono variant="small">
              {props.patch.text ?? uiText("taskChangesEncoding")}
            </Label>
          }
        >
          <DiffView
            testID="task-changes-diff"
            patch={text()}
            language={props.patch.path}
            layout="unified"
            indicators="classic"
            lineHeight={type("body").line}
            fontFamily={monoFontFamily(fonts())}
            styles={{
              lineNumber: { color: c().faint },
              lineAdded: { backgroundColor: c().greenFill },
              lineDeleted: { backgroundColor: c().redFill },
              indicatorAdded: { color: c().green },
              indicatorDeleted: { color: c().red },
              separator: { color: c().muted, backgroundColor: c().surface },
            }}
          />
        </If>
      </View>
    </SmoothScroll>
  );
}
