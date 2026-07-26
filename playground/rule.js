import {
  coreRules,
  mergeObjectProperties,
  pruneUnusedBindings,
  unflattenSequenceSwitch,
} from "#dejs";

export const rules = {
  "www.mps.gov.cn": {
    decryptTargetName: "_0x494e",
    rules: [
      ...coreRules,
      mergeObjectProperties,
      unflattenSequenceSwitch,
      pruneUnusedBindings,
    ],
  },
  "match.yuanrenxue.cn/2": {
    decryptTargetName: "$dbsm_0x536d",
    rules: [
      ...coreRules,
      unflattenSequenceSwitch,
      pruneUnusedBindings,
    ],
  },
  "www.jxyy.gov.cn": {
    decryptTargetName: "a0_0xf9c3",
    rules: [
      ...coreRules,
      mergeObjectProperties,
      unflattenSequenceSwitch,
      pruneUnusedBindings,
    ],
  },
};
