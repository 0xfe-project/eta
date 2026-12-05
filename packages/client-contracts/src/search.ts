import type { MessageView } from "./product";

export interface SearchArgs {
  query: string;
  cursor?: string;
  limit?: number;
}

export interface SearchHit {
  conversationId: string;
  messageId: string;
  seq: number;
  author: MessageView["author"];
  agentId?: string;
  createdAt: number;
  archived: boolean;
  snippet: { text: string; before: boolean; after: boolean };
}

export interface SearchResult {
  /** Unarchived groups' hits first, then archived groups'; each newest first. */
  hits: SearchHit[];
  /**
   * Pass it back as `cursor` for the next page. Present while there may be more: a page can come
   * back short, or empty, with a cursor (the host stops after 25 ms of work), and the page after
   * the last hit can be empty with none.
   */
  nextCursor?: string;
  /** Present until the first build of the index is complete: rows seen so far, and rows in all. */
  indexing?: { indexed: number; total: number };
}
