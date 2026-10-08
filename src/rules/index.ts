import type { Rule } from "../engine/index.js";
import { normalizeStrings } from "./normalize/normalizeStrings.js";
import { freezeFunctionSource } from "./normalize/freezeFunctionSource.js";
import { foldDecryptWrappers } from "./decode/foldDecryptWrappers.js";
import { foldKnownCalls } from "./decode/foldKnownCalls.js";
import { foldRuntimeTables } from "./decode/foldRuntimeTables.js";
import { mergeObjectProperties } from "./decode/mergeObjectProperties.js";
import { foldConstants } from "./simplify/foldConstants.js";
import { foldConditions } from "./simplify/foldConditions.js";
import { inlineObjectHelpers } from "./inline/inlineObjectHelpers.js";
import { unflattenSequenceSwitch } from "./reconstruct/unflattenSequenceSwitch.js";
import { unflattenIntegerSwitch } from "./reconstruct/unflattenIntegerSwitch.js";
import { pruneUnusedBindings } from "./cleanup/pruneUnusedBindings.js";
import { normalizePropertySyntax } from "./cleanup/normalizePropertySyntax.js";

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
  freezeFunctionSource,
  foldDecryptWrappers,
  foldKnownCalls,
  foldRuntimeTables,
  mergeObjectProperties,
  foldConstants,
  foldConditions,
  inlineObjectHelpers,
  unflattenSequenceSwitch,
  unflattenIntegerSwitch,
  pruneUnusedBindings,
  normalizePropertySyntax,
};
