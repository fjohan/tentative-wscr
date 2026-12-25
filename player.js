"use strict";

// Replay runs on a separate document. No synthetic events go to the editor.
(() => {
  const dialog = byId("player");
  const timeline = byId("timeline");
  const speed = byId("speed");
  const play = byId("play");
  const preview = byId("preview");
  const file = byId("file");
  let replay, frame, lastTick;

  function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") +
      "." + Math.floor(ms % 1000 / 100);
  }

  function drawText() {
    const { dot, mark } = replay.caret;
    const start = Math.min(dot, mark), end = Math.max(dot, mark);
    const caret = document.createElement("span");
    caret.className = "caret";
    const selection = document.createElement("mark");
    selection.textContent = replay.text.slice(start, end);
    const middle = dot === start ? [caret, selection] : [selection, caret];
    preview.replaceChildren(replay.text.slice(0, start), ...middle, replay.text.slice(end));
    const scroll = replay.scroll;
    preview.classList.toggle("recordedScroll", !!scroll);
    if (scroll) {
      preview.scrollTop = scroll.scrollTop;
      preview.scrollLeft = scroll.scrollLeft;
      return;
    }
    const bounds = preview.getBoundingClientRect();
    const cursor = caret.getBoundingClientRect();
    if (cursor.bottom > bounds.bottom || cursor.top < bounds.top) {
      preview.scrollTop += cursor.top - bounds.top - preview.clientHeight / 2;
    }
  }

  function updatePlayButton() {
    play.querySelector("use").setAttribute("href", frame ? "#pauseIcon" : "#playIcon");
    play.querySelector("span").textContent = frame ? "Pause" : replay?.finished ? "Replay" : "Play";
  }

  function drawTime() {
    byId("clock").textContent = formatTime(replay.elapsed) + " / " + formatTime(replay.duration);
  }

  function render() {
    const event = replay?.event;
    for (const id of ["play", "speed", "begin", "previous", "next", "end", "timeline"]) {
      byId(id).disabled = !replay;
    }
    updatePlayButton();
    byId("eventName").className = event ? "badge " + event.method : "";
    byId("eventName").textContent = event?.method ?? (replay ? "Starting document" : "No events recorded");
    byId("eventDetails").textContent = event ? describe(event) : "";
    timeline.max = replay?.editCount ?? 0;
    timeline.value = replay?.edit ?? 0;
    if (!replay) {
      preview.textContent = "Open a JSON log or record events in the editor first.";
      for (const id of ["eventNumber", "editNumber", "clock"]) byId(id).textContent = "";
      return;
    }
    play.disabled = speed.disabled = !replay.entries.length;
    byId("begin").disabled = replay.position === 0 && !replay.elapsed;
    byId("end").disabled = replay.finished;
    byId("previous").disabled = replay.edit === 0;
    byId("next").disabled = replay.edit === replay.editCount;
    timeline.disabled = !replay.editCount;
    byId("eventNumber").textContent = "Event " + replay.position + " of " + replay.entries.length;
    byId("editNumber").textContent = "Edit " + replay.edit + " of " + replay.editCount;
    drawTime();
    drawText();
  }

  function pause() {
    cancelAnimationFrame(frame);
    frame = null;
    updatePlayButton();
  }

  function advanceClock() {
    const now = performance.now();
    const previous = replay.position;
    replay.advance(now - lastTick);
    lastTick = now;
    if (replay.finished) pause();
    if (previous !== replay.position) render();
    else drawTime();
  }

  function tick() {
    advanceClock();
    if (frame) frame = requestAnimationFrame(tick);
  }

  play.onclick = () => {
    if (frame) {
      advanceClock();
      pause();
      return;
    }
    if (replay.finished) replay.seekEvent(0);
    lastTick = performance.now();
    frame = requestAnimationFrame(tick);
    render();
  };
  speed.onchange = () => {
    if (frame) advanceClock();
    replay.setSpeed(speed.value === "fixed" ? "fixed" : Number(speed.value));
    render();
  };

  function seek(position) {
    pause();
    replay.seekEvent(position);
    render();
  }
  byId("begin").onclick = () => seek(0);
  byId("end").onclick = () => seek(replay.entries.length);
  byId("previous").onclick = () => seek(replay.edits[replay.edit - 1]);
  byId("next").onclick = () => seek(replay.edits[replay.edit + 1]);
  timeline.oninput = () => seek(replay.edits[Number(timeline.value)]);

  function load(next, name) {
    pause();
    replay = next;
    byId("source").textContent = name;
    byId("loadError").textContent = "";
    // The sample's calls are synchronous, so real-time playback is nearly instant.
    speed.value = replay && replay.duration < 100 ? "fixed" : "1";
    if (replay && speed.value === "fixed") replay.setSpeed("fixed");
    render();
  }

  byId("replay").onclick = () => {
    dialog.showModal();
    const entries = doc.entries;
    load(entries.length ? new LogReplay(entries, { startTime:doc.startTime }) : null, "Current log");
  };
  byId("load").onclick = () => {
    pause();
    file.click();
  };
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = "";
    try {
      const saved = LogFile.decode(await logStore.load(selected));
      if (dialog.open) load(saved, selected.name);
    } catch (error) {
      byId("loadError").textContent = error.message;
    }
  };
  byId("exitPlayer").onclick = () => dialog.close();
  dialog.onclose = () => {
    pause();
    replay = null;
    preview.replaceChildren();
  };
})();
