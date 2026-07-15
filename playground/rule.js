import {
  foldConditions,
  foldConstants,
  foldKnownCalls,
  inlineObjectHelpers,
  mergeObjectProperties,
  pruneUnusedBindings,
  unflattenSequenceSwitch,
} from "#dejs";

const DEFAULT_RULES = [
  foldKnownCalls,
  mergeObjectProperties,
  foldConstants,
  foldConditions,
  inlineObjectHelpers,
  unflattenSequenceSwitch,
  pruneUnusedBindings,
];

export const rules = {
  "www.mps.gov.cn": {
    decryptTargetName: "_0x494e",
    rules: DEFAULT_RULES,
  },
  "match.yuanrenxue.cn/2": {
    decryptTargetName: "$dbsm_0x536d",
    rules: DEFAULT_RULES,
  },
};
