import type { Pass } from "../types.js";
import { normalizeStrings } from "./normalizeStrings.js";
import { foldDecrypt } from "./foldDecrypt.js";
import { foldConstants } from "./foldConstants.js";
import { foldConditions } from "./foldConditions.js";
import { inlineHelpers } from "./inlineHelpers.js";
import { mergeObjectProps } from "./mergeObjectProps.js";
import { flattenSwitch } from "./flattenSwitch.js";
import { pruneBindings } from "./pruneBindings.js";

export const corePasses: Pass[] = [
  normalizeStrings,
  foldDecrypt,
  foldConstants,
  foldConditions,
  inlineHelpers,
];

export {
  normalizeStrings,
  foldDecrypt,
  foldConstants,
  foldConditions,
  inlineHelpers,
  mergeObjectProps,
  flattenSwitch,
  pruneBindings,
};
