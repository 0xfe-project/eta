import type { EtaEditorSkin } from "../../shared/editor-skin-types";
import { context } from "nsh";
import { hint } from "../controls";
import { Lightbox, picturePreview } from "../picture-viewer";
import { Chip, MentionChip, PastePreview } from "./chip";
import { LegacySuggestionList } from "./suggestion-list";

/** Default Minimalist visual skin matching the original `EtaEditor` chrome. */
export const legacyEditorSkin: EtaEditorSkin = {
  style: "legacy",
  Chip,
  MentionChip,
  PastePreview,
  PicturePreview: picturePreview,
  hint,
  Lightbox,
  SuggestionList: LegacySuggestionList,
};

/** Active visual skin for `EtaEditor` and `TextSystem` views (`"legacy"` by default). */
export const EtaEditorSkinContext = context<EtaEditorSkin>(legacyEditorSkin);

/** Provider switching the visual skin inside an editor or workspace subtree. */
export const EtaEditorSkinProvider = EtaEditorSkinContext.Provider;
