// Web excludes the native module. TypeScript falls back here only when NSH
// omits its generated declaration. The platform guard skips the import at runtime.
export interface MdnsService {
  name: string;
  host: string;
  port: number;
  addresses: string[];
  txt: Record<string, string>;
}

export const Mdns: {
  browse: (
    serviceType: string,
    options?: { timeoutMs?: number | null } | null,
  ) => Promise<MdnsService[]>;
};
