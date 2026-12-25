const test = require("node:test");
const assert = require("node:assert/strict");
const { DocumentFilter } = require("./document-filter.js");

test("one entry per call, even when a replacement is unchanged", () => {
  const calls = [];
  const doc = new DocumentFilter(entry => calls.push(entry));
  doc.insertString(0, "Hello!");
  doc.replace(0, 5, "Hi");
  doc.replace(0, 2, "Hi");
  doc.remove(2, 1);
  assert.equal(doc.text, "Hi");
  assert.deepEqual(doc.entries, calls);
  assert.deepEqual(calls.map(e => [e.id, e.method, e.offset, e.length, e.removed, e.inserted]), [
    [1, "insertString", 0, 0, "", "Hello!"],
    [2, "replace", 0, 5, "Hello", "Hi"],
    [3, "replace", 0, 2, "Hi", "Hi"],
    [4, "remove", 2, 1, "!", ""]
  ]);
  doc.clearLog();
  assert.equal(doc.entries.length, 0);
  assert.equal(doc.text, "Hi");
});

test("bad ranges leave the text and log untouched", () => {
  const doc = new DocumentFilter();
  assert.throws(() => doc.insertString(1, "oops"), RangeError);
  assert.throws(() => doc.replace(-1, 0, "oops"), RangeError);
  assert.throws(() => doc.remove(0, 1), RangeError);
  assert.equal(doc.text, "");
  assert.equal(doc.entries.length, 0);
});

test("textarea line endings and UTF-16 offsets", () => {
  const doc = new DocumentFilter();
  doc.insertString(0, "A\r\n🙂B");
  assert.equal(doc.remove(2, 2).removed, "🙂");
  assert.equal(doc.text, "A\nB");
});

test("keyboard and caret events share the edit log and preserve event order", () => {
  const { bindEditor } = require("./document-filter.js");
  const editor = Object.assign(new EventTarget(), {
    value: "", selectionStart: 0, selectionEnd: 0, selectionDirection: "none"
  });
  const doc = bindEditor(editor);
  const fire = (type, fields) => editor.dispatchEvent(Object.assign(new Event(type), fields));
  const key = { code: "KeyA", key: "A", shiftKey: true, repeat: false };
  fire("keydown", key);
  fire("beforeinput");
  editor.value = "A";
  editor.selectionStart = editor.selectionEnd = 1;
  fire("input");
  fire("keyup", key);
  fire("selectionchange");
  assert.deepEqual(doc.entries.map(e => e.method),
    ["keyPressed", "insertString", "caretUpdate", "keyReleased"]);
  assert.equal(doc.entries[0].shiftKey, true);
  assert.equal(doc.entries[0].code, "KeyA");
  assert.equal(doc.entries[3].dot, 1);
  assert.equal(doc.entries[3].mark, 1);

  editor.selectionStart = 0;
  editor.selectionDirection = "backward";
  fire("select");
  fire("selectionchange");
  editor.selectionDirection = "forward";
  fire("selectionchange");
  assert.deepEqual(doc.entries.slice(4).map(e => [e.dot, e.mark]), [[0, 1], [1, 0]]);
  assert.equal(doc.text, "A");
  doc.clearLog();
  fire("selectionchange");
  assert.equal(doc.entries.length, 0);
});

test("editor scrolling records both axes once per position and keeps the selection", () => {
  const { bindEditor } = require("./document-filter.js");
  const editor = Object.assign(new EventTarget(), {
    value: "Hello", selectionStart: 1, selectionEnd: 4, selectionDirection: "backward",
    scrollTop: 0, scrollLeft: 0
  });
  const doc = bindEditor(editor);
  editor.scrollTop = 42.5;
  editor.scrollLeft = 10;
  editor.dispatchEvent(new Event("scroll"));
  editor.dispatchEvent(new Event("scroll"));
  const events = doc.entries.filter(e => e.method === "scrollChange");
  assert.equal(events.length, 1);
  const { scrollTop, scrollLeft, dot, mark } = events[0];
  assert.deepEqual([scrollTop, scrollLeft, dot, mark], [42.5, 10, 1, 4]);
  assert.equal(doc.text, "Hello");
});

test("JTextPane input matches Swing and changing dialect leaves earlier events intact", () => {
  const { bindEditor } = require("./document-filter.js");
  const editor = Object.assign(new EventTarget(), {
    value: "", selectionStart: 0, selectionEnd: 0, selectionDirection: "none"
  });
  const doc = bindEditor(editor);
  doc.inputDialect = "replace";
  function input(start, end, value, caret) {
    editor.selectionStart = start;
    editor.selectionEnd = end;
    editor.dispatchEvent(new Event("beforeinput"));
    editor.value = value;
    editor.selectionStart = editor.selectionEnd = caret;
    editor.dispatchEvent(new Event("input"));
  }
  input(0, 0, "a", 1);
  input(1, 1, "ab", 2);
  input(0, 2, "x", 1);
  input(1, 1, "x\n", 2);
  input(2, 2, "x\ncat", 5);
  input(5, 5, "x\nca", 4);
  input(0, 0, "\nca", 0);
  input(0, 2, "a", 0);
  doc.insertString(0, "A");
  doc.inputDialect = "insertString";
  input(2, 2, "Aab", 3);
  input(1, 3, "Ax", 2);
  assert.deepEqual(doc.entries.filter(e => "inserted" in e)
      .map(e => [e.method, e.offset, e.length, e.inserted]), [
    ["replace",0,0,"a"], ["replace",1,0,"b"], ["replace",0,2,"x"],
    ["replace",1,0,"\n"], ["replace",2,0,"cat"], ["remove",4,1,""],
    ["remove",0,1,""], ["remove",0,2,""], ["insertString",0,0,"A"],
    ["insertString",2,0,"b"], ["replace",1,2,"x"]
  ]);
});

test("history comes from input events, including menu commands without keypresses", () => {
  const { bindEditor } = require("./document-filter.js");
  const editor = Object.assign(new EventTarget(), {
    value: "Hello", selectionStart: 5, selectionEnd: 5, selectionDirection: "none"
  });
  const doc = bindEditor(editor);
  const fire = (type,inputType) => editor.dispatchEvent(Object.assign(new Event(type),{inputType}));
  fire("beforeinput","historyUndo");
  editor.value = "";
  editor.selectionStart = editor.selectionEnd = 0;
  fire("input","");
  editor.value = "Hello";
  editor.selectionStart = editor.selectionEnd = 5;
  fire("input","historyRedo");
  assert.deepEqual(doc.entries.map(e => e.method),["insertString","undo","caretUpdate","redo","caretUpdate"]);
});

test("click uses editor coordinates with scroll and follows caret movement", () => {
  const { bindEditor } = require("./document-filter.js");
  const editor = Object.assign(new EventTarget(), {
    value: "test", selectionStart: 0, selectionEnd: 0, selectionDirection: "none",
    scrollLeft: 10, scrollTop: 80, clientWidth: 400, clientHeight: 180, clientLeft:0, clientTop:0,
    getBoundingClientRect: () => ({left:100, top:200})
  });
  const doc = bindEditor(editor);
  editor.selectionStart = editor.selectionEnd = 2;
  editor.dispatchEvent(Object.assign(new Event("click"),{clientX:125,clientY:240}));
  assert.deepEqual(doc.entries.map(e=>e.method),["insertString","caretUpdate","mouseClicked"]);
  const {mouseX,mouseY,dot,mark} = doc.entries.at(-1);
  assert.deepEqual([mouseX,mouseY,dot,mark],[35,120,2,2]);
});
