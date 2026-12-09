/** The Brave key is sealed in the host's credential table and never returned to settings. */
import type { WebSearchKeyStore } from "@eta/server";
import type { EncryptedCredentialTable } from "../credentials/table";

const INTEGRATION = "web";
const OWNER = "search";
const KIND = "brave";

export class WebSearchKey implements WebSearchKeyStore {
  readonly #table: EncryptedCredentialTable;

  constructor(table: EncryptedCredentialTable) {
    this.#table = table;
  }

  has(): boolean {
    return this.read() !== undefined;
  }

  read(): string | undefined {
    const value = this.#table.read(INTEGRATION, OWNER, KIND);
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  }

  /** A single line of visible characters, long enough for diagnostics' secret scrubber. */
  write(apiKey: string): void {
    const clean = apiKey.trim();
    if (!/^[\x21-\x7E]{8,512}$/.test(clean))
      throw new Error("invalid_web_search_key");
    this.#table.write(INTEGRATION, OWNER, KIND, clean);
  }

  clear(): void {
    this.#table.erase(INTEGRATION, OWNER, KIND);
  }
}
