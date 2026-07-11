import { defineProfile } from "../profile.js";
import { coreRules } from "../rules/index.js";

export const coreProfile = defineProfile({
  id: "core",
  rules: coreRules,
});
