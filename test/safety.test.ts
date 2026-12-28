import { describe, expect, test } from "bun:test";
import vm from "node:vm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  deobfuscate, deobfuscateFile, defineRule, coreRules,
  foldConstants, foldConditions, inlineObjectHelpers, foldKnownCalls, foldDecryptWrappers,
  mergeObjectProperties, pruneUnusedBindings, unflattenSequenceSwitch, unflattenIntegerSwitch,
  freezeFunctionSource, foldRuntimeTables, normalizePropertySyntax,
  type Rule, type Fingerprint,
} from "#dejs";

function observe(source: string): string {
  try {
    const value = vm.runInNewContext(source, {}, {timeout: 500});
    if (typeof value === "number") return "number:" + (Object.is(value, -0) ? "-0" : String(value));
    return typeof value + ":" + JSON.stringify(value);
  } catch (error) {
    return "throw:" + (error as Error).name;
  }
}

const cases: Array<[string, string, Rule[]]> = [
  ["logical operand values", "+(0||5);", [foldConstants]],
  ["logical short circuit values", "+('x'||'y');", [foldConstants]],
  ["logical condition", "if(('x'||'y')==='x'){'yes'}else{'no'}", [foldConditions]],
  ["negative zero", "1 / -0;", [foldConstants]],
  ["var hoisting in a dead branch", "function f(){if(false){var x=1}return x}f();", [foldConditions]],
  ["destructured var hoisting", "function f(){if(false){var {x}=null}return x}f();", [foldConditions]],
  ["Annex B block functions", "function f(){if(false){function g(){}}return typeof g}f();", [foldConditions]],
  ["eager helper arguments", "var out=[];var h={and:function(a,b){return a&&b}};h.and(false,out.push('hit'));out;", [inlineObjectHelpers]],
  ["argument order", "var n=0;var h={f:function(a,b){return b-a}};h.f(n++,n++);", [inlineObjectHelpers]],
  ["object argument identity", "var h={same:function(a){return a===a}};h.same({});", [inlineObjectHelpers]],
  ["regex argument identity", "var h={same:function(a){return a===a}};h.same(/x/);", [inlineObjectHelpers]],
  ["free binding capture", "var z=10;var h={add:function(a){return a+z}};function f(z){return h.add(1)}f(100);", [inlineObjectHelpers]],
  ["helper property writes", "var h={x:1};h.x=2;h.x;", [inlineObjectHelpers]],
  ["helper object replacement", "var h={x:1};h={x:2};h.x;", [inlineObjectHelpers]],
  ["helper alias writes", "var h={x:1};var a=h;a.x=2;h.x;", [inlineObjectHelpers]],
  ["duplicate property", "var h={x:1,x:function(){return 2}};typeof h.x;", [inlineObjectHelpers]],
  ["spread overwrite", "var h={x:1,...{x:2}};h.x;", [inlineObjectHelpers]],
  ["local function declaration", "var h={f:function(a){function g(x){return x+1}return g(a)}};h.f(1);", [inlineObjectHelpers]],
  ["call receiver", "var obj={fn:function(){'use strict';return typeof this}};var h={call:function(fn,a){return fn(a)}};h.call(obj.fn,1);", [inlineObjectHelpers]],
  ["async helpers", "var h={f:async function(a){return a+1}};h.f(1) instanceof Promise;", [inlineObjectHelpers]],
  ["delete target", "var h={x:1};delete h.x;Object.keys(h);", [inlineObjectHelpers]],
  ["unbound read during cleanup", "var ignored=missing;'ok';", [pruneUnusedBindings]],
  ["write-only binding", "function f(){'use strict';let x=0;x=1;return 'ok'}f();", [pruneUnusedBindings]],
  ["destructuring default effects", "var out=[];var {x=out.push('hit')}={};out;", [pruneUnusedBindings]],
  ["coercion effects", "var out=[];var obj={valueOf(){out.push('hit');return 1}};var ignored=+obj;out;", [pruneUnusedBindings]],
  ["custom builtin method", "var out=[];var obj={slice(){out.push('hit')}};var ignored=obj.slice();out;", [pruneUnusedBindings]],
  ["throwing builtin call", "var ignored='x'.repeat(-1);'ok';", [pruneUnusedBindings]],
  ["direct eval bindings", "function f(){var x=1;return eval('x')}f();", [pruneUnusedBindings]],
  ["sequence terminal return", "function f(){var seq=['0'];var i=0;while(true){switch(seq[i++]){case '0':var x=1;return 7}break}return 9}f();", [unflattenSequenceSwitch]],
  ["sequence index reads", "var seq=['0'];var i=0;var out=[];while(true){switch(seq[i++]){case '0':out.push(i);continue}break}[i,out];", [unflattenSequenceSwitch]],
  ["mutated sequence", "var seq=['0','1'];seq.reverse();var i=0;var out=[];while(true){switch(seq[i++]){case '0':out.push(0);continue;case '1':out.push(1);continue}break}out;", [unflattenSequenceSwitch]],
  ["typed sequence keys", "var seq=[0];var i=0;var out=[];while(true){switch(seq[i++]){case '0':out.push('wrong');continue}break}out;", [unflattenSequenceSwitch]],
  ["loop condition effects", "var seq=['0'];var i=0;var out=[];while(!![out.push('test')]){switch(seq[i++]){case '0':out.push('body');continue}break}out;", [unflattenSequenceSwitch]],
  ["unreachable case var hoisting", "function f(){var seq=['0'];var i=0;while(true){switch(seq[i++]){case '0':var a=1;continue;case '1':var hidden=2;continue}break}return hidden}f();", [unflattenSequenceSwitch]],
  ["filtered sequence assignments", "var o={a:0};o.b=1,o.a=2;o.a;", [mergeObjectProperties]],
  ["intervening writes", "var v=1;var o={};v=2;o.x=v;o.x;", [mergeObjectProperties]],
  ["intervening object reads", "var o={};var out=Object.keys(o);o.x=1;out;", [mergeObjectProperties]],
  ["embedded assignments", "function f(x){return x}var o={};f(o.x=1);o.x;", [mergeObjectProperties]],
  ["prototype assignment", "var o={};o.__proto__={x:1};Object.keys(o);", [mergeObjectProperties]],
  ["integer external state", "var s=0;while(s!==1){switch(s){case 0:s=1;break}}s;", [unflattenIntegerSwitch]],
  ["integer case state reads", "var s=0;var out=[];while(s!==2){switch(s){case 0:out.push(s);s=1;break;case 1:out.push(s);s=2;break}}out;", [unflattenIntegerSwitch]],
  ["for init/update effects", "var s=0;var out=[];for(out.push('init');s!==1;out.push('update')){switch(s){case 0:out.push('case');s=1;break}}out;", [unflattenIntegerSwitch]],
  ["integer unreachable var hoisting", "function f(){var s=0;while(s!==2){switch(s){case 0:s=2;break;case 1:var hidden=1;s=2;break}}return hidden}f();", [unflattenIntegerSwitch]],
  ["integer state changed before loop", "var s=0;s=1;var out=[];while(s!==2){switch(s){case 0:out.push(0);s=2;break;case 1:out.push(1);s=2;break}}out;", [unflattenIntegerSwitch]],
  ["fallthrough is not goto", "var s=0;var out=[];while(s!==2){switch(s){case 0:out.push(0);s=1;case 1:out.push(1);s=2;break}}out;", [unflattenIntegerSwitch]],
  ["overridden function source", "function f(){}f.toString=()=> 'custom';f.toString();", [freezeFunctionSource]],
  ["reassigned function source", "var f=function original(){};f=function replacement(){};f.toString().includes('replacement');", [freezeFunctionSource]],
  ["destructuring member write", "var h={x:1};({a:h.x}={a:2});h.x;", [inlineObjectHelpers]],
  ["member returned through nested object alias", "var h={n:{v:1}};var child=h.n;child.v=2;h.n.v;", [inlineObjectHelpers]],
  ["indirect eval bindings", "var h={x:1};(0,eval)('h.x=2');h.x;", [inlineObjectHelpers]],
  ["Function constructor bindings", "var h={x:1};Function('h.x=2')();h.x;", [inlineObjectHelpers]],
  ["property syntax", 'var o={"ready":1,"data-id":2};[o["ready"],o["data-id"]];', [normalizePropertySyntax]],
];

describe("semantic regression cases", () => {
  for (const [name, source, rules] of cases) {
    test(name, () => {
      const result = deobfuscate(source, {rules});
      expect(result.errors).toEqual([]);
      expect(result.stable).toBe(true);
      expect(observe(result.code)).toBe(observe(source));
    });
  }
});

describe("decrypt binding and initialization", () => {
  const fingerprint: Fingerprint = {decryptTargetName: "dec", decryptFn: (x) => "D" + x};
  for (const [name, source] of [
    ["reassigned alias", "function dec(x){return 'D'+x}var a=dec;a=x=>'X'+x;a(1);"],
    ["use before initialization", "function dec(x){return 'D'+x}var out=dec(n);var n=1;out;"],
    ["mutated object", "function dec(x){return 'D'+x}var cfg={n:1};cfg.n=2;dec(cfg.n);"],
    ["escaped nested object", "function dec(x){return 'D'+x}var cfg={n:{v:1}};var child=cfg.n;child.v=2;dec(cfg.n.v);"],
    ["shadowed target", "function dec(x){return 'D'+x}function f(dec){return dec(1)}f(x=>'X'+x);"],
  ]) {
    test(name, () => {
      const result = deobfuscate(source, {rules: [foldKnownCalls], fingerprint});
      expect(result.errors).toEqual([]);
      expect(observe(result.code)).toBe(observe(source));
    });
  }
  test("wrapper target is not rebound at the call site", () => {
    const source = "function dec(x){return 'D'+x}function w(x){return dec(x)}function f(dec){return w(1)}f(x=>'X'+x);";
    const result = deobfuscate(source, {rules: [foldDecryptWrappers], fingerprint});
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe(observe(source));
  });
  test("safe wrappers and constant arguments still decode", () => {
    const source = "function dec(x){return 'D'+x}function w(x){return dec(x+1)}const n=1;w(n);";
    const result = deobfuscate(source, {rules: [foldDecryptWrappers, foldKnownCalls], fingerprint});
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe("string:\"D2\"");
    expect(result.code).not.toContain("w(n)");
  });
});

describe("useful transformations remain enabled", () => {
  test("stable helper aliases and data arguments", () => {
    const helper = deobfuscate("var h={add:function(a,b){return a+b}};var alias=h;alias.add(1,2);", {rules: [inlineObjectHelpers]});
    expect(helper.errors).toEqual([]);
    expect(helper.changed).toBe(true);
    expect(observe(helper.code)).toBe("number:3");
    const source = "function dec(x){return 'D'+x}var cfg={n:1};dec(cfg.n);";
    const decoded = deobfuscate(source, {rules: [foldKnownCalls], fingerprint: {decryptTargetName: "dec", decryptFn: x => "D"+x}});
    expect(decoded.errors).toEqual([]);
    expect(decoded.code).toContain('"D1"');
  });
  test("stable helper calls", () => {
    const result = deobfuscate("var h={add:function(a,b){return a+b}};h.add(1,2);", {rules: [inlineObjectHelpers]});
    expect(result.errors).toEqual([]);
    expect(result.changed).toBe(true);
    expect(result.code).not.toContain("h.add(1, 2)");
    expect(observe(result.code)).toBe("number:3");
  });
  test("adjacent object initialization", () => {
    const result = deobfuscate("var o={};o.a=1;o.b=function(){return 2};[o.a,o.b()];", {rules: [mergeObjectProperties]});
    expect(result.errors).toEqual([]);
    expect(result.changed).toBe(true);
    expect(result.code).not.toContain("o.a =");
    expect(observe(result.code)).toBe("object:[1,2]");
  });
  test("sequence and integer dispatchers are reconstructed", () => {
    const fixtures: Array<[string, Rule]> = [
      ["var seq=['0'];var i=0;var out=[];while(true){switch(seq[i++]){case '0':out.push('x');continue}break}out;", unflattenSequenceSwitch],
      ["var s=0;var out=[];while(s!==1){switch(s){case 0:out.push('x');s=1;break}}out;", unflattenIntegerSwitch],
    ];
    for (const [source, rule] of fixtures) {
      const result = deobfuscate(source, {rules: [rule]});
      expect(result.errors).toEqual([]);
      expect(result.code).not.toContain("switch");
      expect(observe(result.code)).toBe(observe(source));
    }
  });
  test("source freezing is optional and works for stable functions", () => {
    expect(coreRules.some((rule) => rule.id === freezeFunctionSource.id)).toBe(false);
    const source = "function f(){return 1}f.toString();";
    const result = deobfuscate(source, {rules: [freezeFunctionSource]});
    expect(result.errors).toEqual([]);
    expect(result.code).not.toContain(".toString()");
    expect(observe(result.code)).toBe(observe(source));
  });
});

describe("bounded trusted runtime tables", () => {
  const shell = "function NS(){};NS.data=function(){return ['A','B']}();NS.get=function(i){return NS.data[i]};";
  const options = {rules: [foldRuntimeTables], fingerprint: {runtimeTableExecution: "trusted" as const}};
  test("execution requires an explicit trusted opt-in", () => {
    const result = deobfuscate(shell + "var a=NS.get;a(0);", {rules: [foldRuntimeTables]});
    expect(result.changed).toBe(false);
    expect(result.errors).toEqual([]);
  });
  for (const [name, suffix] of [
    ["scope shadowing", "var a=NS.get;function f(a){return a(0)};[a(0),f(()=> 'X')];"],
    ["live array mutations", "var a=NS.get;var b=['mark'].concat(a);b.shift();[a(0),b[0](1)];"],
    ["alias captures before mutation", "var a=NS.get;var b=['mark'].concat(a);var c=b[1];b.shift();c(1);"],
    ["reassigned table alias", "var a=NS.get;a=()=> 'X';a(0);"],
  ]) {
    test(name, () => {
      const source = shell + suffix;
      const result = deobfuscate(source, options);
      expect(result.errors).toEqual([]);
      expect(observe(result.code)).toBe(observe(source));
    });
  }
  test("literal string calls still fold", () => {
    const result = deobfuscate(shell + "var a=NS.get;a(1);", options);
    expect(result.errors).toEqual([]);
    expect(result.changed).toBe(true);
    expect(result.code).toContain('"B"');
  });
  test("objects are only numbered in closed equality/state uses", () => {
    const source = "function NS(){};NS.data=function(){var o={tag:'x'};return [[o,o]]}();NS.get=function(){return NS.data};var a=NS.get;[a()[0][0]===a()[0][1],typeof a()[0][0]];";
    const result = deobfuscate(source, options);
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe("object:[true,\"object\"]");
    expect(result.changed).toBe(true);
  });
  test("reference state dispatchers still fold", () => {
    const source = "function NS(){};NS.data=function(){var a={},b={};return [[a,b,a]]}();NS.get=function(){return NS.data};var read=NS.get;var s=read()[0][0];var out=[];while(s!==read()[0][1]){switch(s){case read()[0][0]:out.push('hit');s=read()[0][1];break}}out;";
    const result = deobfuscate(source, {...options, rules: [foldRuntimeTables, unflattenIntegerSwitch]});
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe(observe(source));
    expect(result.code).not.toContain("switch");
  });
  test("constructors do not expose host globals", () => {
    const source = "function NS(){};NS.data=function(){return [String.constructor('return typeof process')()]}();NS.get=function(i){return NS.data[i]};var a=NS.get;a(0);";
    const result = deobfuscate(source, options);
    expect(result.changed).toBe(false);
    expect(result.errors).toEqual([]);
  });
  test("array prototype changes are not replayed as builtins", () => {
    const source = "Array.prototype.concat=function(){return ['mark',()=> 'X']};" + shell +
      "var a=NS.get;var b=['mark'].concat(a);var c=b[1];c(0);";
    const result = deobfuscate(source, options);
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe(observe(source));
  });
  test("business statements cannot be included in a later shell snapshot", () => {
    const source = shell + "var a=NS.get;var first=a(0);NS.data=function(){return ['X']}();[first,a(0)];";
    const result = deobfuscate(source, options);
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe(observe(source));
  });
  test("reference identity is shared across accessors", () => {
    const source = "function NS(){};NS.data=function(){var o={},p={};return [[o,p,o]]}();" +
      "NS.getA=function(){return NS.data};NS.getB=function(){return [[NS.data[0][1],NS.data[0][0],NS.data[0][1]]]};" +
      "var a=NS.getA,b=NS.getB;[a()[0][0]===b()[0][1],a()[0][0]===b()[0][0]];";
    const result = deobfuscate(source, options);
    expect(result.errors).toEqual([]);
    expect(result.changed).toBe(true);
    expect(observe(result.code)).toBe("object:[true,false]");
  });
  test("probing infinite functions has a whole-execution deadline", () => {
    const source = "function NS(){};NS.data=function(){return []}();NS.get=function(){while(true){}};var a=NS.get;a(0);";
    const start = Date.now();
    const result = deobfuscate(source, {...options, fingerprint: {runtimeTableExecution: "trusted", runtimeTableTimeoutMs: 150}});
    expect(Date.now() - start).toBeLessThan(2500);
    expect(result.changed).toBe(false);
    expect(result.errors).toEqual([]);
  });
});

describe("pipeline commit integrity", () => {
  test("failed rules roll back and do not report stable success", () => {
    const bad = defineRule({id: "test.throw", phase: "simplify", apply(context) {
      context.ast.program.body = [];
      throw new Error("failed after mutation");
    }});
    const result = deobfuscate("1;", {rules: [bad]});
    expect(result.errors).toHaveLength(1);
    expect(result.changed).toBe(false);
    expect(result.stable).toBe(false);
    expect(observe(result.code)).toBe("number:1");
  });
  test("unreported structural changes roll back", () => {
    const bad = defineRule({id: "test.count", phase: "simplify", apply(context) {
      context.ast.program.body = [];
      return 0;
    }});
    const result = deobfuscate("1;", {rules: [bad]});
    expect(result.errors).toHaveLength(1);
    expect(observe(result.code)).toBe("number:1");
  });
  test("diagnostic observer failures also roll back", () => {
    const result = deobfuscate("function f(){};f.toString();", {
      rules: [freezeFunctionSource], onDiagnostic() { throw new Error("observer failure"); },
    });
    expect(result.errors).toHaveLength(1);
    expect(result.changed).toBe(false);
    expect(result.stable).toBe(false);
    expect(result.code).toContain(".toString()");
  });
  test("failed file processing preserves existing output", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dejs-regression-"));
    const input = path.join(directory, "input.js");
    const output = path.join(directory, "output.js");
    try {
      fs.writeFileSync(input, "1;");
      fs.writeFileSync(output, "existing output");
      const bad = defineRule({id: "test.file", phase: "cleanup", apply() {throw new Error("failure");}});
      expect(() => deobfuscateFile(input, output, {rules: [bad]})).toThrow();
      expect(fs.readFileSync(output, "utf8")).toBe("existing output");
    } finally {
      fs.unlinkSync(input);
      fs.unlinkSync(output);
      fs.rmdirSync(directory);
    }
  });
});

describe("provider boundaries", () => {
  test("knowing an argument value does not permit dropping its side effects", () => {
    const source = "var out=[];function side(){out.push('hit');return 1}function dec(x){return 'D'+x}dec(side());out;";
    const result = deobfuscate(source, {
      rules: [foldKnownCalls],
      fingerprint: {decryptTargetName: "dec", decryptFn: x => "D"+x},
      providers: {valueResolvers: [{
        id: "test.side-value",
        resolve(path) {
          return path.isCallExpression() && path.get("callee").isIdentifier({name: "side"}) ?
            {value: 1, replaceable: false} : null;
        },
      }]},
    });
    expect(result.errors).toEqual([]);
    expect(observe(result.code)).toBe(observe(source));
  });
  test("cycles and non-data objects are not accepted as static values", () => {
    const cycle: any[] = []; cycle.push(cycle);
    for (const value of [cycle, new Date()]) {
      const result = deobfuscate("unknown(1);", {rules: [foldKnownCalls], providers: {valueResolvers: [{
        id: "test.invalid",
        resolve() {return {value: value as any, replaceable: true};},
      }]}});
      expect(result.errors).toEqual([]);
      expect(result.changed).toBe(false);
    }
  });
});
