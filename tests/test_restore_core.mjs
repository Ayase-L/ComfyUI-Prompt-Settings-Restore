import assert from "node:assert/strict";
import {
  applyKSamplerSeed, applyPowerLoraValues, extractCombinerValues, extractKSamplerSeed,
  extractLibraryValues, extractPowerLoraValues, findLibraryCombinerConnections, findSingleNode,
  matchKSamplers, parseWorkflowMetadata, restoreLibraryCombinerConnections, setWidgetValues,
} from "../web/restore_core.mjs";

const libraryState = JSON.stringify({ selected_ids: ["a"], snapshot: [{ id: "a", prompt: "alice" }] });
const workflow = parseWorkflowMetadata({ workflow: JSON.stringify({ nodes: [
  { id: 10, type: "OPTPromptLibrarySelector", widgets_values: [libraryState, "newline", true, false] },
  { id: 20, type: "PromptCombiner", inputs: [{ name: "quality_external", link: 7 }], properties: { prompt_combiner: { restore: {
    schema_version: 1,
    categories: { quality: { text: "masterpiece", enabled: true } },
    settings: { section_separator: "Comma", trim_spaces: true },
  } } } },
], links: [[7, 10, 0, 20, 0, "STRING"]] }) });

assert.equal(findSingleNode(workflow, "OPTPromptLibrarySelector", "library").type, "OPTPromptLibrarySelector");
assert.deepEqual(extractLibraryValues(workflow.nodes[0]), {
  selection_json: libraryState, separator: "newline", simple_combine: true, anima_character_clauses: false,
});
assert.equal(extractCombinerValues(workflow.nodes[1]).quality_text, "masterpiece");
const widget = { name: "quality_text", value: "", callback(value) { this.called = value; } };
assert.equal(setWidgetValues({ widgets: [widget] }, { quality_text: "best quality" }), 1);
assert.equal(widget.value, "best quality");
assert.equal(widget.called, "best quality");
const connections = findLibraryCombinerConnections(workflow, workflow.nodes[0], workflow.nodes[1]);
assert.deepEqual(connections, [{ originSlot: 0, inputName: "quality_external" }]);
const targetLibrary = { connect(slot, target, targetSlot) { this.connection = [slot, target, targetSlot]; } };
const targetCombiner = { inputs: [{ name: "quality_external", link: 99 }], disconnectInput(slot) { this.disconnected = slot; } };
assert.equal(restoreLibraryCombinerConnections(targetLibrary, targetCombiner, connections), 1);
assert.equal(targetCombiner.disconnected, 0);
assert.deepEqual(targetLibrary.connection.slice(0, 2), [0, targetCombiner]);

// Match the serialized widget order, including settings and Trigger word before Other 2–9.
const legacyCombinerValues = [
  ...Array.from({ length: 11 }, (_, index) => [`category ${index}`, true]).flat(),
  "Custom", " / ", false, true, false, "trigger", false,
];
const otherCategories = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [
  `other_${index + 2}`, { text: `additional ${index + 2}`, enabled: index % 2 === 0 },
]));
const arrayCombiner = extractCombinerValues({ widgets_values: [
  ...legacyCombinerValues,
  ...Object.values(otherCategories).flatMap(({ text, enabled }) => [text, enabled]),
] });
const namedCombiner = extractCombinerValues({ properties: { prompt_combiner: { restore: {
  schema_version: 1, categories: otherCategories, settings: {},
} } } });
for (const values of [arrayCombiner, namedCombiner]) {
  const widgets = Object.entries(otherCategories).flatMap(([key]) => [
    { name: `${key}_text`, value: "old" }, { name: `${key}_enabled`, value: true },
  ]);
  assert.equal(setWidgetValues({ widgets }, values), 16);
  for (const [key, { text, enabled }] of Object.entries(otherCategories)) {
    assert.equal(widgets.find(({ name }) => name === `${key}_text`).value, text);
    assert.equal(widgets.find(({ name }) => name === `${key}_enabled`).value, enabled);
  }
}
assert.equal(arrayCombiner.section_separator, "Custom");
assert.equal(arrayCombiner.trigger_word_text, "trigger");
const oldCombiner = extractCombinerValues({ widgets_values: legacyCombinerValues });
const unchangedOther = { name: "other_2_text", value: "keep" };
setWidgetValues({ widgets: [unchangedOther] }, oldCombiner);
assert.equal(unchangedOther.value, "keep");
assert.equal(oldCombiner.trigger_word_enabled, false);

const otherInputs = Object.keys(otherCategories).map((key) => ({ name: `${key}_external` }));
const otherSource = { id: 20, inputs: otherInputs };
const otherConnections = findLibraryCombinerConnections({
  links: otherInputs.map((_, index) => [index, 10, index, 20, index, "STRING"]),
}, { id: 10 }, otherSource);
const restoredOtherConnections = [];
const otherTarget = { inputs: [...otherInputs].reverse() };
assert.equal(restoreLibraryCombinerConnections({
  connect(originSlot, target, targetSlot) {
    restoredOtherConnections.push([originSlot, target.inputs[targetSlot].name]);
  },
}, otherTarget, otherConnections), 8);
assert.deepEqual(restoredOtherConnections, otherInputs.map((input, index) => [index, input.name]));

const loraSource = {
  widgets_values: ['[{"name":"style.safetensors","enabled":true,"strength_model":0.8,"strength_clip":0.7},{"name":"ignored.safetensors","enabled":false,"strength_model":1,"strength_clip":1},{"name":"new.safetensors","enabled":true,"strength_model":0.6,"strength_clip":0.5}]'],
  properties: { "Show Strengths": "Separate Model & Clip", Match: "style" }, mode: 2,
};
const loraValues = extractPowerLoraValues(loraSource);
const loraTarget = {
  properties: {}, powerLora: { state: { value: '[{"name":"style.safetensors","enabled":false,"strength_model":1,"strength_clip":1},{"name":"existing.safetensors","enabled":true,"strength_model":0.4,"strength_clip":0.4},{"name":"ignored.safetensors","enabled":true,"strength_model":0.3,"strength_clip":0.3}]' }, rebuild(preserve) { this.preserve = preserve; } },
  graph: { beforeChange() { this.before = true; }, afterChange() { this.after = true; } },
};
const loraResult = applyPowerLoraValues(loraTarget, loraValues);
const mergedLoras = JSON.parse(loraTarget.powerLora.state.value);
assert.deepEqual(mergedLoras.map((row) => row.name), ["style.safetensors", "existing.safetensors", "ignored.safetensors", "new.safetensors"]);
assert.equal(mergedLoras[0].enabled, true);
assert.equal(mergedLoras[0].strength_model, 0.8);
assert.equal(mergedLoras[1].strength_model, 0.4);
assert.equal(mergedLoras[1].enabled, false);
assert.equal(mergedLoras[2].enabled, false);
assert.equal(mergedLoras[2].strength_model, 0.3);
assert.deepEqual(loraResult, { restored: 2, added: 1, disabled: 2, total: 4 });
assert.equal(loraTarget.properties.Match, "style");
assert.equal(loraTarget.powerLora.preserve, true);
assert.equal(loraTarget.mode, 2);
const seedTarget = { widgets: [
  { name: "seed", value: 0 }, { name: "control_after_generate", value: "randomize" },
] };
assert.equal(extractKSamplerSeed({ widgets_values: [123456789, "randomize"] }), 123456789);
applyKSamplerSeed(seedTarget, 123456789);
assert.equal(seedTarget.widgets[0].value, 123456789);
assert.equal(seedTarget.widgets[1].value, "fixed");
assert.throws(() => extractKSamplerSeed({ widgets_values: ["bad"] }), /seed値/);
const samplerSources = [{ id: 3 }, { id: 8 }];
const samplerTargets = [{ id: 8 }, { id: 3 }, { id: 12 }];
assert.deepEqual(matchKSamplers(samplerSources, samplerTargets).map(({ source, target }) => [source.id, target.id]), [[3, 3], [8, 8]]);
assert.deepEqual(matchKSamplers([{ id: 1 }], [{ id: 2 }]).map(({ source, target }) => [source.id, target.id]), [[1, 2]]);
assert.throws(() => matchKSamplers([{ id: 1 }, { id: 2 }], [{ id: 8 }]), /ノードID/);
assert.throws(() => findSingleNode({ nodes: [] }, "PromptCombiner", "combiner"), /ありません/);
console.log("restore_core tests passed");
