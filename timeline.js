// 오디오 시각에서 묶음 경계, 칸, 샷 수를 계산한다.

export function nextBoundary(startTime, now, seconds, margin = 0.05) {
  const cycles = Math.floor((now + margin - startTime) / seconds) + 1;
  return startTime + Math.max(1, cycles) * seconds;
}

export function selectionBoundary(startTime, now, seconds, pendingWhen, pendingSeconds, margin = 0.05) {
  if (pendingWhen === undefined) return nextBoundary(startTime, now, seconds, margin);
  if (pendingWhen - now > margin + 1e-7) return pendingWhen;
  return nextBoundary(pendingWhen, pendingWhen, pendingSeconds, margin);
}

function floorAtBoundary(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) < 1e-7 ? nearest : Math.floor(value);
}

export function normalizeEase(value) {
  return ["1.0", "1.1", "1.2"].includes(value) ? value : "1.0";
}

export function cellSeconds(ease) {
  return { "1.0": 0.5, "1.1": 0.55, "1.2": 0.6 }[normalizeEase(ease)];
}

export function shotPeriodLabel(pattern, ease) {
  const seconds = Math.round(pattern.length * cellSeconds(ease) * 10) / 10;
  return `${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(1)}초마다 한 샷`;
}

export function currentCell(startTime, now, cellCount, cell = 0.5) {
  const elapsed = Math.max(0, now - startTime);
  return floorAtBoundary(elapsed / cell) % cellCount;
}

export function lastShotOffset(pattern, cell = 0.5) {
  return pattern.lastIndexOf("B") * cell;
}

export function shotCount(startTime, now, loopSeconds, firstShotOffset) {
  const elapsed = Math.max(0, now - startTime);
  if (elapsed + 1e-7 < firstShotOffset) return 0;
  return floorAtBoundary((elapsed - firstShotOffset) / loopSeconds) + 1;
}

export function sessionElapsed(sessionStart, now) {
  return Math.max(0, now - sessionStart);
}

export function totalShotCount(shotsBefore, loopStart, now, loopSeconds, firstShotOffset) {
  return shotsBefore + shotCount(loopStart, now, loopSeconds, firstShotOffset);
}

export function barHasShot(pattern, barIndex) {
  return pattern.slice(barIndex * 4, barIndex * 4 + 4).includes("B");
}

export function playheadPosition(startTime, now, cellCount, cell = 0.5) {
  const elapsedCells = Math.max(0, now - startTime) / cell;
  return ((elapsedCells + 0.5) % cellCount) / cellCount;
}
