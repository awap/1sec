// 음원을 재생하고 선택과 악보 화면을 잇는다.

import {
  barHasShot,
  lastShotOffset,
  nextBoundary,
  playheadPosition,
  sessionElapsed,
  shotCount,
  totalShotCount,
} from "./timeline.js";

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

function render() {
  if (!running) return;
  const now = context.currentTime;
  if (pending && now >= pending.when) {
    shotsBefore += shotCount(loopStart, pending.when, SECONDS[activeLoop], lastShotOffset(PATTERNS[activeLoop]));
    source = pending.source;
    activeLoop = pending.name;
    loopStart = pending.when;
    pending = undefined;
    drawScore(activeLoop);
    updateButtons();
  }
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
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (running && wakeToggle.checked) wakeLock = lock;
    else lock.release();
  } catch {
    wakeToggle.checked = false;
    message.textContent = "화면 켜 두기를 사용할 수 없습니다";
  }
}

function stop() {
  running = false;
  starting = false;
  pending?.source.stop();
  pending = undefined;
  source?.stop();
  source = undefined;
  cancelAnimationFrame(animation);
  playButton.classList.remove("running");
  playButton.setAttribute("aria-label", "시작");
  playhead.hidden = true;
  counter.textContent = "0분 00초 · 0번째 샷";
  updateButtons();
  const lock = wakeLock;
  wakeLock = undefined;
  lock?.release().catch(() => {});
}

async function start() {
  if (running || starting) return;
  starting = true;
  playButton.disabled = true;
  if (!context) {
    if ("audioSession" in navigator) navigator.audioSession.type = "playback";
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    try { context = new AudioContext({ sampleRate: 48000 }); }
    catch { context = new AudioContext(); }
    context.onstatechange = () => {
      if (running && context.state !== "running") stop();
    };
    gain = context.createGain();
    gain.gain.value = Number(volume.value);
    gain.connect(context.destination);
  }
  if (!Object.keys(buffers).length) {
    const entries = await Promise.all(Object.entries(audioData).map(async ([name, data]) =>
      [name, await context.decodeAudioData(data)]));
    buffers = Object.fromEntries(entries);
    audioData = {};
  }
  await context.resume();
  activeLoop = selectedLoop;
  sessionStart = Math.round((context.currentTime + 0.03) * context.sampleRate) / context.sampleRate;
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
  await setWakeLock();
  render();
}

buttons.forEach((button) => button.addEventListener("click", () => {
  selectedLoop = button.dataset.loop;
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
  else start().catch((error) => {
    starting = false;
    playButton.disabled = false;
    message.textContent = error.message || "재생을 시작하지 못했습니다";
  });
});
volume.addEventListener("input", () => { if (gain) gain.gain.value = Number(volume.value); });
wakeToggle.addEventListener("change", async () => wakeToggle.checked ? setWakeLock() : wakeLock?.release());
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  if (running && context.state !== "running") stop();
  else await setWakeLock();
});

async function load() {
  if (!(window.AudioContext || window.webkitAudioContext)) throw new Error("이 브라우저는 Web Audio를 지원하지 않습니다");
  if (!("wakeLock" in navigator)) {
    wakeToggle.checked = false;
    wakeToggle.disabled = true;
    message.textContent = "이 브라우저는 화면 켜 두기를 지원하지 않습니다";
  }
  const manifest = await fetch("./audio/manifest.json").then((response) => {
    if (!response.ok) throw new Error("음원을 받지 못했습니다");
    return response.json();
  });
  document.querySelector("#kit-label").textContent = `실험용 · 키트 ${manifest.kit_id.slice(0, 8)}`;
  const entries = await Promise.all(manifest.files.map(async ({ file }) => {
    const response = await fetch(`./audio/${file}`);
    if (!response.ok) throw new Error("음원을 받지 못했습니다");
    return [file.replace(".wav", ""), await response.arrayBuffer()];
  }));
  audioData = Object.fromEntries(entries);
  playButton.disabled = false;
}

drawScore(activeLoop);
load().catch((error) => { message.textContent = error.message || "음원을 받지 못했습니다"; });
