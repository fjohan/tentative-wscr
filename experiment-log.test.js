const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DocumentFilter } = require("./document-filter.js");
const { LogFile } = require("./log-storage.js");
const { ExperimentLog } = require("./experiment-log.js");

const sample = fs.readFileSync(path.join(__dirname, "exp_subj_json_1.json"), "utf8");

test("the reference file opens, steps both ways and round-trips exactly", () => {
  const replay = LogFile.decode(sample);
  assert.equal(replay.entries.length, 1259);
  assert.equal(replay.editCount, 282);
  assert.equal(replay.times[1], 86.799636);
  const model = new DocumentFilter();
  model.restore(replay);
  assert.equal(model.text.length, 206);
  assert.ok(ExperimentLog.encode(model, replay.caret) === sample);
  replay.seekEdit(281);
  assert.equal(replay.text.length, 207);
  replay.seekEdit(0);
  assert.equal(replay.text, "");
  replay.seekEdit(282);
  assert.equal(replay.text, model.text);
});

test("resuming the reference preserves metadata and all original event records", () => {
  const model = new DocumentFilter();
  model.restore(LogFile.decode(sample));
  model.insertString(206, "!");
  const file = ExperimentLog.encode(model, {dot:207,mark:207});
  const [[head],events] = JSON.parse(file);
  const [[original],history] = JSON.parse(sample);
  assert.equal(head.startTime,original.startTime);
  assert.equal(head.tokensInFinalText,207);
  assert.deepEqual(events.slice(0,1259),history);
  assert.equal(events.at(-1).event,"<replace>");
  const restored = new DocumentFilter();
  restored.restore(LogFile.decode(file));
  assert.equal(restored.text,model.text);
});

test("new logs use the sample schema, even after clearing history", () => {
  const model = new DocumentFilter();
  model.insertString(0, "A🙂");
  model.clearLog(1,3);
  model.keyPressed({key:"Enter",code:"Enter",keyCode:13},1,3);
  model.replace(1,2,"\n");
  model.caretUpdate(2,2);
  model.keyReleased({key:"Enter",code:"Enter",keyCode:13},2,2);
  model.scrollChange(42,12,2,2);
  model.remove(1,1);
  const file = ExperimentLog.encode(model,{dot:1,mark:1});
  const [[header],events] = JSON.parse(file);
  const [[sampleHeader],examples] = JSON.parse(sample);
  assert.deepEqual(Object.keys(header),Object.keys(sampleHeader));
  for (const e of events) {
    const example = examples.find(row=>row.event===e.event);
    assert.deepEqual(Object.keys(e),Object.keys(example));
    assert.equal(e.eventID,example.eventID);
    assert.equal(e.relativeTime,((e.when-header.startTime)/1e9).toFixed(3));
  }
  assert.equal(events.find(e=>e.eventID===207).keyCode,10);
  const restored = new DocumentFilter();
  restored.restore(LogFile.decode(file));
  assert.equal(restored.text,"A");
  assert.deepEqual(restored.scroll,{scrollTop:42,scrollLeft:12});
  events[0].eventID = 999;
  assert.throws(()=>LogFile.decode(JSON.stringify([[header],events])));
});

test("Java undo, redo and mouse log files round-trip and rewind without lost text", () => {
  for (const [file, count, size] of [["undo_redo.json", 370, 176], ["mouse_clicks.json", 40, 38]]) {
    const source = fs.readFileSync(path.join(__dirname, file), "utf8");
    const replay = LogFile.decode(source);
    assert.equal(replay.editCount, count);
    const model = new DocumentFilter();
    model.restore(replay);
    assert.equal(model.text.length,size);
    assert.ok(ExperimentLog.encode(model,replay.caret) === source);
    const session = LogFile.encode(model,replay.caret);
    const resumed = new DocumentFilter();
    resumed.restore(LogFile.decode(session));
    assert.deepEqual(resumed.entries,model.entries);
    for(let i = count; i >= 0; i--) replay.seekEdit(i);
    assert.equal(replay.text,"");
    replay.seekEvent(replay.entries.length);
    assert.equal(replay.text,model.text);
  }
});

test("inconsistent nested removed text is rejected", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname,"undo_redo.json"),"utf8"));
  data[1].find(e => e.effect?.event === "<remove>").effect.str = "unexpected";
  assert.throws(() => LogFile.decode(JSON.stringify(data)),/History effect/);
});

test("native history records one reversible edit per action including grouped typing", () => {
  const model = new DocumentFilter();
  for (const ch of "cat") model.replace(model.text.length,0,ch);
  model.applyHistory("undo","",0);
  model.applyHistory("redo","cat",3);
  model.remove(2,1);
  model.applyHistory("undo","cat",3);
  model.applyHistory("redo","ca",2);
  model.replace(0,2,"car");
  model.applyHistory("undo","ca",0);
  const bytes = ExperimentLog.encode(model,{dot:2,mark:2});
  const effects = JSON.parse(bytes)[1].filter(e => e.effect).map(e => e.effect);
  assert.deepEqual(effects,[
    {event:"<replace>",offset:0,length:3,str:"",oldStr:"cat"},
    {event:"<replace>",offset:0,length:0,str:"cat",oldStr:""},
    {event:"<insertString>",offset:2,str:"t"},
    {event:"<remove>",offset:2,length:1,str:"t"},
    {event:"<replace>",offset:0,length:3,str:"ca",oldStr:"car"}
  ]);
  const replay = LogFile.decode(bytes);
  for (const [i,text] of [[10,"ca"],[9,"car"],[8,"ca"],[7,"cat"],[6,"ca"],[5,"cat"],[4,""],[3,"cat"]]) {
    replay.seekEdit(i);
    assert.equal(replay.text,text);
  }
});
