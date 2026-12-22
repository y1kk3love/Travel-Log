import { travelBetween } from './geo.js';

export const isNote = (p) => p.category === 'note';
// 메모 항목은 번호를 차지하지 않는다: 장소에만 1, 2, 3… 을 붙인다 (label)
export function numbered(places) {
  let n = 0;
  return places.map((p) => ({ ...p, label: isNote(p) ? null : String(++n) }));
}

export function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// 시간이 비어 있는 장소의 도착 시각을 추정한다: 이전 장소 시각 + 머무는 시간 + 이동 시간.
// 메모 항목(category 'note')은 건너뛰고, 앞에 시각이 있는 장소가 없으면 추정하지 않는다.
// 반환: [{ id, time, estimated }]
// 이동 시간은 직선거리 추정: 3km 까지는 도보, 넘으면 차 (geo.js travelBetween).
export function estimateTimes(places) {
  let prev = null; // { time, stay, place }
  return places.map((p) => {
    if (p.category === 'note') return { id: p.id, time: p.time ?? null, estimated: false };
    if (p.time) { prev = { time: p.time, place: p }; return { id: p.id, time: p.time, estimated: false }; }
    if (!prev) return { id: p.id, time: null, estimated: false };
    const time = addMinutes(prev.time, (prev.place.stayMinutes ?? 0) + travelBetween(prev.place, p).minutes);
    prev = { time, place: p };
    return { id: p.id, time, estimated: true };
  });
}

// 오늘 모드: 지금 시각 기준으로 "지금 있는 곳"과 "다음 갈 곳"을 고른다.
// times 는 estimateTimes() 결과(같은 순서). 시각이 있는(입력 또는 추정) 장소만 후보. 메모는 제외.
// 반환: { currentIndex, nextIndex, done } (done: 오늘 일정이 모두 지남)
export function pickNext(places, times, nowHHMM) {
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const now = toMin(nowHHMM);
  let currentIndex = null;
  let nextIndex = null;
  places.forEach((p, i) => {
    if (p.category === 'note' || !times[i]?.time) return;
    const t = toMin(times[i].time);
    if (t <= now) currentIndex = i;
    else if (nextIndex == null) nextIndex = i;
  });
  const anyTimed = places.some((p, i) => p.category !== 'note' && times[i]?.time);
  return { currentIndex, nextIndex, done: anyTimed && nextIndex == null };
}
