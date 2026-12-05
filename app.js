// 음원을 재생하고 선택과 악보 화면을 잇는다.

import {
  barHasShot,
  lastShotOffset,
  nextBoundary,
  playheadPosition,
  sessionElapsed,
  shotCount,
  totalShotCount,
} from "./timeline.js?v=5eecc715";

export const PATTERNS = {
  atom: "uBuB",
  molecule: "uSusuBuB",
  system: "CSusuBuBuSusuSus",
};
const SECONDS = { atom: 2, molecule: 4, system: 8 };
const buttons = [...document.querySelectorAll("[data-loop]")];
const cells = document.querySelector("#cells");
const playhead = document.querySelector("#playhead");
const playButton = document.querySelector("#play");
const counter = document.querySelector("#counter");
const volume = document.querySelector("#volume");
const wakeToggle = document.querySelector("#wake");
const message = document.querySelector("#message");

let context;
let gain;
let audioData = {};
let buffers = {};
let source;
let activeLoop = "system";
let selectedLoop = "system";
let sessionStart = 0;
let loopStart = 0;
let shotsBefore = 0;
let pending;
let running = false;
let starting = false;
let animation;
let wakeLock;
let wakeRequest = 0;
let loadFailed = false;
let loading = false;
let lastAudioTime;
let lastClockTime;

const START_FAILED = "소리를 시작하지 못했습니다. 다시 눌러 주세요";
const INTERRUPTED = "소리가 끊겨 멈췄습니다. 다시 누르면 시작합니다";
const LOAD_FAILED = "음원을 받지 못했습니다. 다시 누르면 다시 받습니다";

function withTimeout(promise, milliseconds) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), milliseconds);
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function drawScore(name) {
  const pattern = PATTERNS[name];
  cells.style.gridTemplateColumns = `repeat(${pattern.length}, 1fr)`;
  cells.replaceChildren(...[...pattern].map((kind, index) => {
    const cell = document.createElement("div");
    cell.className = `cell ${kind}`;
    if (barHasShot(pattern, Math.floor(index / 4))) cell.classList.add("atom-bar");
    const mark = document.createElement("span");
    mark.className = "mark";
    cell.append(mark);
    return cell;
  }));
}

function makeSource(name, when) {
  const next = context.createBufferSource();
  next.buffer = buffers[name];
  next.loop = true;
  next.connect(gain);
  next.start(when);
  return next;
}

function updateButtons() {
  buttons.forEach((button) => {
    button.classList.toggle("selected", button.dataset.loop === selectedLoop);
    button.classList.toggle("pending", Boolean(pending) && selectedLoop !== activeLoop && button.dataset.loop === selectedLoop);
  });
}

function promotePending(now) {
  if (!pending || now < pending.when) return;
  shotsBefore += shotCount(loopStart, pending.when, SECONDS[activeLoop], lastShotOffset(PATTERNS[activeLoop]));
  source = pending.source;
  activeLoop = pending.name;
  loopStart = pending.when;
  pending = undefined;
  drawScore(activeLoop);
  updateButtons();
}

function render() {
  if (!running) return;
  const now = context.currentTime;
  const clockNow = performance.now();
  if (now === lastAudioTime) {
    if (clockNow - lastClockTime > 1000) {
      stop(INTERRUPTED);
      return;
    }
  } else {
    lastAudioTime = now;
    lastClockTime = clockNow;
  }
  promotePending(now);
  const pattern = PATTERNS[activeLoop];
  playhead.style.left = `${playheadPosition(loopStart, now, pattern.length) * 100}%`;
  const elapsed = sessionElapsed(sessionStart, now);
  const total = Math.floor(elapsed);
  const shots = totalShotCount(shotsBefore, loopStart, now, SECONDS[activeLoop], lastShotOffset(pattern));
  counter.textContent = `${Math.floor(total / 60)}분 ${String(total % 60).padStart(2, "0")}초 · ${shots}번째 샷`;
  animation = requestAnimationFrame(render);
}

async function setWakeLock() {
  if (!running || !wakeToggle.checked || !("wakeLock" in navigator)) return;
  const request = ++wakeRequest;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (request !== wakeRequest || !running || !wakeToggle.checked) {
      lock.release().catch(() => {});
      return;
    }
    const previous = wakeLock;
    wakeLock = lock;
    if (previous !== lock) previous?.release().catch(() => {});
  } catch (error) {
    if (request !== wakeRequest) return;
    if (error?.name === "NotAllowedError") wakeToggle.checked = false;
    message.textContent = "화면 켜 두기를 사용할 수 없습니다";
    console.error(error);
  }
}

function stop(reason = "") {
  running = false;
  starting = false;
  wakeRequest += 1;
  pending?.source.stop();
  pending = undefined;
  source?.stop();
  source = undefined;
  cancelAnimationFrame(animation);
  playButton.classList.remove("running");
  playButton.setAttribute("aria-label", "시작");
  playhead.hidden = true;
  counter.textContent = "0분 00초 · 0번째 샷";
  drawScore(selectedLoop);
  updateButtons();
  const lock = wakeLock;
  wakeLock = undefined;
  lock?.release().catch(() => {});
  const oldContext = context;
  context = undefined;
  gain = undefined;
  if (oldContext) {
    oldContext.onstatechange = null;
    oldContext.close().catch(() => {});
  }
  if (reason) message.textContent = reason;
}

async function start() {
  if (running || starting) return;
  starting = true;
  playButton.disabled = true;
  if ("audioSession" in navigator) navigator.audioSession.type = "playback";
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  try { context = new AudioContext({ sampleRate: 48000 }); }
  catch { context = new AudioContext(); }
  const thisContext = context;
  const resumed = thisContext.resume();
  thisContext.onstatechange = () => {
    if (context === thisContext && running && thisContext.state !== "running") stop(INTERRUPTED);
  };
  gain = thisContext.createGain();
  gain.gain.value = Number(volume.value);
  gain.connect(thisContext.destination);
  await withTimeout(resumed, 2000);
  if (!Object.keys(buffers).length) {
    const entries = await withTimeout(Promise.all(Object.entries(audioData).map(async ([name, data]) =>
      [name, await thisContext.decodeAudioData(data.slice(0))])), 5000);
    buffers = Object.fromEntries(entries);
    audioData = {};
  }
  activeLoop = selectedLoop;
  sessionStart = Math.round((thisContext.currentTime + 0.03) * thisContext.sampleRate) / thisContext.sampleRate;
  loopStart = sessionStart;
  shotsBefore = 0;
  source = makeSource(activeLoop, loopStart);
  running = true;
  starting = false;
  playButton.disabled = false;
  drawScore(activeLoop);
  playButton.classList.add("running");
  playButton.setAttribute("aria-label", "멈춤");
  playhead.hidden = false;
  message.textContent = "";
  lastAudioTime = thisContext.currentTime;
  lastClockTime = performance.now();
  cancelAnimationFrame(animation);
  render();
  setWakeLock();
}

buttons.forEach((button) => button.addEventListener("click", () => {
  selectedLoop = button.dataset.loop;
  if (running) promotePending(context.currentTime);
  if (running && (selectedLoop !== activeLoop || pending)) {
    const when = pending?.when ?? nextBoundary(loopStart, context.currentTime, SECONDS[activeLoop]);
    if (pending) pending.source.stop();
    else source.stop(when);
    const nextSource = makeSource(selectedLoop, when);
    pending = { name: selectedLoop, when, source: nextSource };
  } else if (!running) drawScore(selectedLoop);
  updateButtons();
}));
playButton.addEventListener("click", () => {
  if (running) stop();
  else if (loadFailed) load();
  else start().catch((error) => {
    console.error(error);
    stop(START_FAILED);
    playButton.disabled = false;
  });
});
volume.addEventListener("input", () => { if (gain) gain.gain.value = Number(volume.value); });
wakeToggle.addEventListener("change", () => {
  if (wakeToggle.checked) setWakeLock();
  else {
    wakeRequest += 1;
    const lock = wakeLock;
    wakeLock = undefined;
    lock?.release().catch(() => {});
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (running && context.state !== "running") stop(INTERRUPTED);
  else setWakeLock();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && running) stop(INTERRUPTED);
});

async function load() {
  if (loading) return;
  loading = true;
  loadFailed = false;
  playButton.disabled = true;
  if (!(window.AudioContext || window.webkitAudioContext)) {
    loading = false;
    throw new Error("이 브라우저는 Web Audio를 지원하지 않습니다");
  }
  const wakeUnsupported = !("wakeLock" in navigator);
  if (wakeUnsupported) {
    wakeToggle.checked = false;
    wakeToggle.disabled = true;
    message.textContent = "이 브라우저는 화면 켜 두기를 지원하지 않습니다";
  }
  try {
    const manifest = await fetch("./audio/manifest.json").then((response) => {
      if (!response.ok) throw new Error("audio fetch failed");
      return response.json();
    });
    const entries = await Promise.all(manifest.files.map(async ({ file }) => {
      const response = await fetch(`./audio/${file}`);
      if (!response.ok) throw new Error("audio fetch failed");
      return [file.replace(".wav", ""), await response.arrayBuffer()];
    }));
    document.querySelector("#kit-label").textContent = `실험용 · 키트 ${manifest.kit_id.slice(0, 8)}`;
    audioData = Object.fromEntries(entries);
    message.textContent = wakeUnsupported ? "이 브라우저는 화면 켜 두기를 지원하지 않습니다" : "";
  } catch (error) {
    console.error(error);
    loadFailed = true;
    message.textContent = LOAD_FAILED;
  } finally {
    loading = false;
    playButton.disabled = false;
  }
}

drawScore(activeLoop);
load().catch((error) => {
  console.error(error);
  loading = false;
  message.textContent = error.message;
});
