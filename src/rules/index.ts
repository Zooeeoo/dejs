import type { Rule } from "../engine/index.js";
import { normalizeStrings } from "./normalize/normalizeStrings.js";
import { foldDecryptWrappers } from "./decode/foldDecryptWrappers.js";
import { foldKnownCalls } from "./decode/foldKnownCalls.js";
import { mergeObjectProperties } from "./decode/mergeObjectProperties.js";
import { foldConstants } from "./simplify/foldConstants.js";
import { foldConditions } from "./simplify/foldConditions.js";
import { inlineObjectHelpers } from "./inline/inlineObjectHelpers.js";
import { unflattenSequenceSwitch } from "./reconstruct/unflattenSequenceSwitch.js";
import { pruneUnusedBindings } from "./cleanup/pruneUnusedBindings.js";

export const coreRules: readonly Rule[] = [
  normalizeStrings,
  foldDecryptWrappers,
  foldKnownCalls,
  foldConstants,
  foldConditions,
  inlineObjectHelpers,
];

export {
  normalizeStrings,
  foldDecryptWrappers,
  foldKnownCalls,
  mergeObjectProperties,
  foldConstants,
  foldConditions,
  inlineObjectHelpers,
  unflattenSequenceSwitch,
  pruneUnusedBindings,
};
