import dwgBoldFile from "../../../../assets/AKRDWGSCNFM-Bold.woff2?url";
import dwgLightFile from "../../../../assets/AKRDWGSCNFM-Light.woff2?url";
import dwgFile from "../../../../assets/AKRDWGSCNFM-Regular.woff2?url";

/**
 * The shipped faces by weight, whole, for widgets. Their own chunk (`widget.tsx` imports it when a
 * widget is ready), so the web app's first load does not carry Light: nothing else draws it.
 */
export const appFaces = [
  { weight: 300, file: dwgLightFile },
  { weight: 400, file: dwgFile },
  { weight: 700, file: dwgBoldFile },
];
