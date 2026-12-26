import type { AttachmentView } from "@eta/client-contracts";

export function attachmentsOf(data: Record<string, unknown>): AttachmentView[] {
  if (!Array.isArray(data.attachments)) return [];
  return (data.attachments as (Partial<AttachmentView> | null)[]).filter(
    (file): file is AttachmentView =>
      typeof file?.id === "string" && typeof file.name === "string",
  );
}
