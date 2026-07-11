import type { Fingerprint } from "../profile.js";
import {
  StaticValueService,
  type AnalysisProviders,
} from "./staticValues.js";

export class AnalysisContext {
  readonly values: StaticValueService;

  constructor(fingerprint: Fingerprint, providers: AnalysisProviders = {}) {
    this.values = new StaticValueService(fingerprint, providers);
  }

  invalidate(): void {
    this.values.invalidate();
  }
}

export {
  StaticValueService,
  type AnalysisProviders,
  type StaticPrimitive,
  type StaticValue,
  type UnresolvedValue,
  type ValueResolution,
  type ValueResolver,
  type ValueResolverContext,
  type ValueResolverResult,
} from "./staticValues.js";
