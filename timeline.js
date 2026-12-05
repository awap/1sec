// 오디오 시각에서 묶음 경계, 칸, 샷 수를 계산한다.

export function nextBoundary(startTime, now, seconds, margin = 0.05) {
  const cycles = Math.floor((now + margin - startTime) / seconds) + 1;
  return startTime + Math.max(1, cycles) * seconds;
}

export function currentCell(startTime, now, cellCount) {
  const elapsed = Math.max(0, now - startTime);
  return Math.floor((elapsed % (cellCount * 0.5)) / 0.5);
}

export function lastShotOffset(pattern) {
  return pattern.lastIndexOf("B") * 0.5;
}

export function shotCount(startTime, now, loopSeconds, firstShotOffset) {
  const elapsed = Math.max(0, now - startTime);
  if (elapsed < firstShotOffset) return 0;
  return Math.floor((elapsed - firstShotOffset) / loopSeconds) + 1;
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

export function playheadPosition(startTime, now, cellCount) {
  const elapsedCells = Math.max(0, now - startTime) / 0.5;
  return ((elapsedCells + 0.5) % cellCount) / cellCount;
}
