// 음원을 재생하고 선택과 악보 화면을 잇는다.

import {
  barHasShot,
  cellSeconds,
  lastShotOffset,
  nextBoundary,
  normalizeEase,
  playheadPosition,
  sessionElapsed,
  selectionBoundary,
  shotCount,
  shotPeriodLabel,
  totalShotCount,
} from "./timeline.js?v=d1a92324";

export const PATTERNS = {
  atom: "uBuB",
  molecule: "uSusuBuB",
  system: "CSusuBuBuSusuSus",
  system12: "CSusuBuBuSusCSusuSusuSus",
};
const buttons = [...document.querySelectorAll("[data-loop]")];
const easeButtons = [...document.querySelectorAll("[data-ease]")];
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
let decoding = {};
let source;
let activeLoop = "system";
let selectedLoop = "system";
let activeEase = "1.0";
let selectedEase = rememberedEase();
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
const AUDIO_KEYS = Object.keys(PATTERNS).flatMap((name) => ["1.0", "1.1", "1.2"].map((ease) => audioKey(name, ease)));
let selectionRequest = 0;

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
  cells.classList.toggle("system12", name === "system12");
  cells.style.gridTemplateColumns = `repeat(${pattern.length}, 1fr)`;
  cells.replaceChildren(...[...pattern].map((kind, index) => {
    const cell = document.createElement("div");
    cell.className = `cell ${kind}`;
    if (barHasShot(pattern, Math.floor(index / 4))) cell.classList.add("atom-bar");
    const mark = document.createElement("span");
    mark.className = "mark";
    cell.append(mark);
    if (barHasShot(pattern, Math.floor(index / 4))) {
      const syllable = document.createElement("small");
      syllable.className = "syllable";
      syllable.textContent = ["은", "나", "은", "나"][index % 4];
      cell.append(syllable);
    }
    return cell;
  }));
}

function audioKey(name, ease) {
  return ease === "1.0" ? name : `${name}-${ease}`;
}

function loopSeconds(name, ease) {
  return PATTERNS[name].length * cellSeconds(ease);
}

function rememberedEase() {
  try { return normalizeEase(localStorage.getItem("ease")); }
  catch { return "1.0"; }
}

function makeSource(name, ease, when) {
  const buffer = buffers[audioKey(name, ease)];
  if (!buffer) throw new Error("audio buffer missing");
  const next = context.createBufferSource();
  next.buffer = buffer;
  next.loop = true;
  next.connect(gain);
  next.start(when);
  return next;
}

function updateButtons() {
  let reserved = pending;
  while (reserved?.next) reserved = reserved.next;
  const hasChange = Boolean(reserved) && (reserved.name !== activeLoop || reserved.ease !== activeEase);
  buttons.forEach((button) => {
    button.classList.toggle("selected", button.dataset.loop === selectedLoop);
    button.classList.toggle("pending", hasChange && reserved.name !== activeLoop && button.dataset.loop === selectedLoop);
  });
  easeButtons.forEach((button) => {
    const selected = button.dataset.ease === selectedEase;
    button.classList.toggle("selected", selected);
    button.classList.toggle("pending", hasChange && reserved.ease !== activeEase && selected);
    button.setAttribute("aria-checked", String(selected));
  });
  buttons.forEach((button) => {
    button.querySelector("span").textContent = shotPeriodLabel(PATTERNS[button.dataset.loop], selectedEase).replace(" 한 샷", "\n한 샷");
  });
}

function promotePending(now) {
  while (pending && now >= pending.when) {
    const oldCell = cellSeconds(activeEase);
    shotsBefore += shotCount(loopStart, pending.when, loopSeconds(activeLoop, activeEase), lastShotOffset(PATTERNS[activeLoop], oldCell));
    source = pending.source;
    activeLoop = pending.name;
    activeEase = pending.ease;
    loopStart = pending.when;
    pending = pending.next;
    drawScore(activeLoop);
    updateButtons();
  }
}

function stopPending(item) {
  while (item) {
    item.source.stop();
    item = item.next;
  }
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
  const cell = cellSeconds(activeEase);
  playhead.style.left = `${playheadPosition(loopStart, now, pattern.length, cell) * 100}%`;
  const elapsed = sessionElapsed(sessionStart, now);
  const total = Math.floor(elapsed);
  const shots = totalShotCount(shotsBefore, loopStart, now, loopSeconds(activeLoop, activeEase), lastShotOffset(pattern, cell));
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
  decoding = {};
  wakeRequest += 1;
  stopPending(pending);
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
  const decodeDeadline = performance.now() + 5000;
  while (true) {
    const loop = selectedLoop;
    const ease = selectedEase;
    const remaining = decodeDeadline - performance.now();
    if (remaining <= 0) throw new Error("timeout");
    await withTimeout(decodeBuffer(audioKey(loop, ease), thisContext), remaining);
    if (loop === selectedLoop && ease === selectedEase) {
      activeLoop = loop;
      activeEase = ease;
      break;
    }
  }
  sessionStart = Math.round((thisContext.currentTime + 0.03) * thisContext.sampleRate) / thisContext.sampleRate;
  loopStart = sessionStart;
  shotsBefore = 0;
  source = makeSource(activeLoop, activeEase, loopStart);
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
  decodeRemaining(thisContext);
}

function decodeBuffer(key, thisContext) {
  if (buffers[key]) return Promise.resolve(buffers[key]);
  if (decoding[key]) return decoding[key];
  const data = audioData[key];
  if (!data) return Promise.reject(new Error("audio data missing"));
  const promise = thisContext.decodeAudioData(data.slice(0))
    .then((buffer) => {
      buffers[key] = buffer;
      return buffer;
    })
    .finally(() => {
      if (decoding[key] === promise) delete decoding[key];
    });
  decoding[key] = promise;
  return promise;
}

function decodeRemaining(thisContext) {
  AUDIO_KEYS.forEach((key) => {
    if (!buffers[key]) decodeBuffer(key, thisContext).catch((error) => console.error(error));
  });
}

function scheduleSelection(loop, ease, now) {
  promotePending(now);
  if (pending?.name === loop && pending.ease === ease) return;
  if (!pending && loop === activeLoop && ease === activeEase) return;
  const when = selectionBoundary(
    loopStart,
    now,
    loopSeconds(activeLoop, activeEase),
    pending?.when,
    pending && loopSeconds(pending.name, pending.ease),
  );
  const nextSource = makeSource(loop, ease, when);
  const next = { name: loop, ease, when, source: nextSource };
  if (pending && when > pending.when) {
    stopPending(pending.next);
    pending.source.stop(when);
    pending.next = next;
  } else {
    if (pending) pending.source.stop();
    else source.stop(when);
    pending = next;
  }
}

async function select(loop, ease) {
  selectedLoop = loop;
  selectedEase = ease;
  const request = ++selectionRequest;
  if (!running) drawScore(selectedLoop);
  updateButtons();
  if (!running) return;
  const thisContext = context;
  const key = audioKey(loop, ease);
  let promise;
  try {
    promise = decodeBuffer(key, thisContext);
    await withTimeout(promise, 5000);
    if (!running || context !== thisContext || request !== selectionRequest) return;
    scheduleSelection(loop, ease, thisContext.currentTime);
    updateButtons();
  } catch (error) {
    console.error(error);
    if (promise && decoding[key] === promise) delete decoding[key];
    if (running && context === thisContext && request === selectionRequest) {
      selectedLoop = pending?.name ?? activeLoop;
      selectedEase = pending?.ease ?? activeEase;
      updateButtons();
    }
  }
}

buttons.forEach((button) => button.addEventListener("click", () => {
  select(button.dataset.loop, selectedEase);
}));
easeButtons.forEach((button) => button.addEventListener("click", () => {
  const ease = normalizeEase(button.dataset.ease);
  try { localStorage.setItem("ease", ease); } catch {}
  select(selectedLoop, ease);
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
  }
  message.textContent = "음원을 받는 중입니다";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const manifest = await fetch("./audio/manifest.json?v=d1a92324", { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error("audio fetch failed");
      return response.json();
    });
    const entries = await Promise.all(manifest.files.map(async ({ file }) => {
      const response = await fetch(`./audio/${file}?v=d1a92324`, { signal: controller.signal });
      if (!response.ok) throw new Error("audio fetch failed");
      return [file.replace(".wav", ""), await response.arrayBuffer()];
    }));
    const received = Object.fromEntries(entries);
    if (AUDIO_KEYS.some((key) => !(key in received))) throw new Error("audio set incomplete");
    document.querySelector("#kit-label").textContent = `실험용 · 키트 ${manifest.kit_id.slice(0, 8)}`;
    audioData = received;
    message.textContent = wakeUnsupported ? "이 브라우저는 화면 켜 두기를 지원하지 않습니다" : "";
  } catch (error) {
    console.error(error);
    loadFailed = true;
    message.textContent = LOAD_FAILED;
  } finally {
    clearTimeout(timeout);
    loading = false;
    playButton.disabled = false;
  }
}

drawScore(activeLoop);
updateButtons();
load().catch((error) => {
  console.error(error);
  loading = false;
  message.textContent = error.message;
});
