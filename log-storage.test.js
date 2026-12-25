const test = require("node:test");
const assert = require("node:assert/strict");
const { DocumentFilter } = require("./document-filter.js");
const { LogFile } = require("./log-storage.js");

test("resume from edits alone and append without changing previous entries", () => {
  const first = new DocumentFilter();
  first.insertString(0, "Test🙂");
  first.replace(0, 4, "A");
  first.caretUpdate(1, 3);
  const bytes = LogFile.encode(first, { dot:1, mark:3 });
  assert.equal(bytes.includes("A🙂"), false);
  const called = [];
  let selection;
  const second = new DocumentFilter(entry => called.push(entry), (_, caret) => selection = caret);
  second.restore(LogFile.decode(bytes));
  assert.deepEqual(called, []);
  assert.deepEqual(first.entries, second.entries);
  assert.deepEqual(selection, { dot:1, mark:3 });
  assert.equal(second.text, "A🙂");
  const event = second.replace(1, 2, "B");
  assert.equal(event.id,4);
  assert.equal(called.length,1);
  assert.deepEqual(second.entries.slice(0,3), first.entries);
  const third = new DocumentFilter();
  third.restore(LogFile.decode(LogFile.encode(second, { dot:2, mark:2 })));
  assert.equal(third.text, "AB");
  assert.deepEqual(third.entries,second.entries);
});

test("cleared history is self-contained before and after the first edit", () => {
  const original = new DocumentFilter();
  original.insertString(0,"existing");
  original.clearLog(1, 3);
  const next = new DocumentFilter();
  next.restore(LogFile.decode(LogFile.encode(original, { dot:1, mark:3 })));
  assert.equal(next.text, "existing");
  assert.equal(next.entries.length, 0);
  next.remove(1,2);
  assert.equal(next.entries[0].initial.text,"existing");
  const replay = LogFile.decode(LogFile.encode(next, { dot:1, mark:1 }));
  replay.seekEdit(1);
  assert.equal(replay.text, "esting");
  replay.seekEdit(0);
  assert.equal(replay.text, "existing");
});

test("old event arrays open and real-time replay excludes session breaks", () => {
  const model = new DocumentFilter();
  model.insertString(0,"ok");
  const previous = [{ ...model.entries[0],time:"2000-01-01T00:00:00.000Z" }];
  model.restore(LogFile.decode(JSON.stringify(previous)));
  const resumed = model.insertString(2,"!");
  assert.equal(model.entries[0].time, previous[0].time);
  const replay = LogFile.decode(LogFile.encode(model, {dot:3,mark:3}));
  assert.equal(replay.duration, resumed.resumeDelay);
  replay.advance(replay.duration);
  assert.equal(replay.text,"ok!");
});

test("invalid saved logs do not change the current session", () => {
  const model = new DocumentFilter();
  model.insertString(0,"abc");
  const file = JSON.parse(LogFile.encode(model, { dot:3,mark:3 }));
  for (const data of [
    "invalid", {}, {...file, version: 123}, {...file, caret: {dot:10,mark:3}},
    [{...file.entries[0],id:5}], [{...file.entries[0],offset:5}],
    [{...file.entries[0],method:"unknown"}]
  ]) {
    assert.throws(() => model.restore(LogFile.decode(JSON.stringify(data))));
    assert.equal(model.text,"abc");
    assert.deepEqual(model.entries,file.entries);
  }
});

test("scroll offsets round-trip, including an empty log, and rewind by edit", () => {
  const doc = new DocumentFilter();
  doc.insertString(0,"text");
  doc.scrollChange(25, 30, 2, 1);
  doc.clearLog(2, 1);
  const saved = LogFile.encode(doc, {dot:2,mark:1});
  const resumed = new DocumentFilter();
  resumed.restore(LogFile.decode(saved));
  assert.deepEqual(resumed.scroll, {scrollTop:25,scrollLeft:30});
  resumed.insertString(4,"A");
  resumed.scrollChange(108, 12, 4, 4);
  resumed.insertString(5,"B");
  const replay = LogFile.decode(LogFile.encode(resumed, {dot:6,mark:6}));
  assert.equal(replay.editCount,2);
  replay.seekEdit(2);
  assert.deepEqual(replay.scroll,{scrollTop:108,scrollLeft:12});
  replay.seekEdit(1);
  assert.deepEqual(replay.scroll,{scrollTop:25,scrollLeft:30});
  replay.seekEvent(2);
  assert.deepEqual(replay.caret,{dot:4,mark:4});
  const invalid = resumed.entries;
  invalid[1] = {...invalid[1],scrollTop:"bad"};
  assert.throws(() => LogFile.decode(JSON.stringify(invalid)));
});

test("browser sessions retain the typing dialect and original edit methods", () => {
  const doc = new DocumentFilter();
  doc.applyInput(0,0,"a");
  doc.inputDialect = "replace";
  doc.applyInput(1,0,"b");
  const copy = new DocumentFilter();
  copy.restore(LogFile.decode(LogFile.encode(doc,{ dot:2,mark:2 })));
  copy.applyInput(2,0,"c");
  assert.deepEqual(copy.entries.map(e => e.method), ["insertString","replace","replace"]);
});
