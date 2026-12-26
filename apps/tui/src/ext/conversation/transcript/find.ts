import type { Feed } from "../feed/store";
import type { TranscriptPane } from "./pane";

export interface FinderHost {
  feed: Feed;
  delivered: () => boolean;
  pane: TranscriptPane;
  gone: () => void;
  failed: (error: unknown) => void;
  again: () => void;
}

export class MessageFinder {
  private readonly host: FinderHost;
  private paging = false;

  constructor(host: FinderHost) {
    this.host = host;
  }

  get searching(): boolean {
    return this.host.feed.store.getState().ui.find !== undefined;
  }

  step(): void {
    const { feed, pane } = this.host;
    const { ui, loaded, rows, hasOlder, loadingOlder } = feed.store.getState();
    const target = ui.find;
    if (!target || !loaded || loadingOlder || this.paging) return;
    if (!this.host.delivered()) return;
    const present = rows.some((row) => row.id === target.messageId);
    const older = rows[0] !== undefined && rows[0].seq > target.seq && hasOlder;
    if (!present && older) {
      this.paging = true;
      feed.loadOlder().then(
        () => {
          this.paging = false;
          this.host.again();
        },
        (error: unknown) => {
          this.done();
          this.paging = false;
          this.host.failed(error);
        },
      );
      return;
    }
    this.done();
    if (!present || !pane.revealRow(target.messageId, target.needle))
      this.host.gone();
  }

  private done(): void {
    this.host.feed.setUi({ find: undefined });
  }
}
