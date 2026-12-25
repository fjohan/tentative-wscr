const test = require("node:test");
const assert = require("node:assert/strict");
const { DocumentFilter } = require("./document-filter.js");
const { LogReplay } = require("./replay.js");

function recording() {
  const doc = new DocumentFilter();
  doc.insertString(0, "Hi 🐈");
  doc.clearLog(3, 5);
  doc.caretUpdate(3, 5);
  doc.replace(3, 2, "fox");
  doc.caretUpdate(6, 6);
  doc.insertString(6, "!\n");
  doc.remove(0, 3);
  doc.caretUpdate(1, 2);
  return doc.entries.map((entry, i) => ({...entry, time: new Date(i * 500).toISOString()}));
}

test("seek by edit skips movement and restores the starting text and selection", () => {
  const data = recording();
  const original = JSON.stringify(data);
  const replay = new LogReplay(JSON.parse(original));
  assert.equal(replay.editCount, 3);
  const states = ["Hi 🐈", "Hi fox", "Hi fox!\n", "fox!\n"];
  for (const index of [0,1,2,3,2,1,0,3,0]) {
    replay.seekEdit(index);
    assert.equal(replay.text, states[index]);
    assert.equal(replay.edit, index);
  }
  assert.deepEqual(replay.caret, {dot:3, mark:5});
  assert.equal(JSON.stringify(replay.entries),original);
});

test("recorded delays, live speed changes, and trailing selection", () => {
  const replay = new LogReplay(recording());
  replay.advance(0);
  assert.equal(replay.position,1);
  replay.advance(499);
  assert.equal(replay.edit,0);
  replay.advance(1);
  assert.equal(replay.edit,1);
  replay.setSpeed(2);
  replay.advance(500);
  assert.equal(replay.edit,2);
  replay.setSpeed(0.5);
  replay.advance(1000);
  assert.equal(replay.edit,3);
  assert.equal(replay.finished,false);
  replay.advance(1000);
  assert.equal(replay.finished,true);
  assert.deepEqual(replay.caret,{dot:1,mark:2});
});

test("simultaneous events retain their order and support fixed spacing", () => {
  const sameTime = recording().map(e => ({...e, time: new Date(0).toISOString()}));
  const replay = new LogReplay(sameTime);
  replay.advance(0);
  assert.equal(replay.text,"fox!\n");
  replay.seekEdit(0);
  replay.setSpeed("fixed");
  replay.advance(1999);
  assert.equal(replay.edit,0);
  replay.advance(1);
  assert.equal(replay.edit,1);
});

test("legacy logs beginning from empty text, and invalid imports", () => {
  const doc = new DocumentFilter();
  doc.insertString(0,"ok");
  const replay = new LogReplay(doc.entries);
  replay.seekEdit(1);
  assert.equal(replay.text,"ok");
  assert.throws(() => new LogReplay([]));
  assert.throws(() => new LogReplay([recording()[1]]));
  assert.throws(() => new LogReplay([{ ...doc.entries[0], method: "unknown" }]));
  assert.throws(() => new LogReplay([{ ...doc.entries[0], time: "unknown" }]));
});
