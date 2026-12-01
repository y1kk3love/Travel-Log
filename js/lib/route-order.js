// 일정 "가까운 순으로 정렬" (순수 함수, 테스트 대상).
// 첫 장소에서 출발해 "아직 안 간 곳 중 지금 자리에서 가장 가까운 곳"을 차례로 고른다 (가장 가까운 이웃, 직선거리).
// - 첫 장소는 제자리. 그 날 마지막 숙소(체크아웃 제외)는 맨 끝에 (하루가 숙소로 끝나는 일정이 흐트러지지 않게)
// - 메모는 바로 앞 장소에 붙어 같이 움직인다. 첫 장소 앞의 메모는 맨 앞에 그대로
// - 위치 없는 장소는 정렬한 곳들 뒤(마지막 숙소 앞)로, 원래 순서대로
// - 거리가 같으면 원래 순서 (같은 자리에 둔 장소들이 흔들리지 않게)
import { hasCoords, distanceKm } from './geo.js';

const isNote = (p) => p?.category === 'note';

// 메모를 앞 장소에 묶은 덩어리들. lead 는 첫 장소보다 앞에 있는 메모
function chunk(items) {
  const lead = [];
  const groups = [];
  for (const p of items) {
    if (!isNote(p)) groups.push([p]);
    else if (groups.length) groups[groups.length - 1].push(p);
    else lead.push(p);
  }
  return { lead, groups };
}

// 그 날 항목(지금 순서) → 새 순서 (같은 객체)
export function nearestOrder(items) {
  const { lead, groups } = chunk(items ?? []);
  if (groups.length <= 2) return [...lead, ...groups.flat()];
  const [first] = groups;
  // 그 날 마지막 숙소는 자리와 상관없이 맨 끝으로. 장소를 더하면 늘 그 날 맨 뒤에 붙어 호텔이 마지막이 아니게 되기 때문.
  // 체크아웃은 아침에 떠나는 곳이라 빼고 거리대로 (예약에서 만든 이름이 "… 체크아웃")
  let stayAt = -1;
  for (let i = groups.length - 1; i > 0; i--) {
    const p = groups[i][0];
    if (p.category === 'stay' && !String(p.name ?? '').trim().endsWith('체크아웃')) { stayAt = i; break; }
  }
  const last = stayAt > 0 ? groups[stayAt] : null;
  const middle = groups.filter((_, i) => i > 0 && i !== stayAt);
  const rest = middle.filter((g) => hasCoords(g[0]));
  const unlocated = middle.filter((g) => !hasCoords(g[0]));
  const ordered = [];
  // 첫 장소에 위치가 없으면, 위치 있는 첫 곳(원래 순서)에서 출발한다
  let here = hasCoords(first[0]) ? first[0] : null;
  if (!here && rest.length) { const g = rest.shift(); ordered.push(g); here = g[0]; }
  while (rest.length) {
    let best = 0;
    let bestKm = Infinity;
    rest.forEach((g, i) => { const km = distanceKm(here, g[0]); if (km < bestKm) { bestKm = km; best = i; } }); // < : 같으면 앞의 것
    const [g] = rest.splice(best, 1);
    ordered.push(g);
    here = g[0];
  }
  return [...lead, ...first, ...ordered.flat(), ...unlocated.flat(), ...(last ?? [])];
}

// 이웃한 위치 있는 장소끼리 직선거리 합 (메모·위치 없는 곳은 건너뛴다). 알림의 "이동 12.4km → 8.1km"
export function routeKm(items) {
  const pts = (items ?? []).filter((p) => !isNote(p) && hasCoords(p));
  let km = 0;
  for (let i = 1; i < pts.length; i++) km += distanceKm(pts[i - 1], pts[i]);
  return km;
}

// 배열 자리(0, 1, 2…)대로 order 를 매길 때 바뀌는 항목만 { id, order }
export function orderUpdates(items) {
  return items.map((p, i) => ({ id: p.id, order: i })).filter((u, i) => items[i].order !== i);
}

// 정렬 결과와 저장할 것. 순서가 그대로면 order 값이 띄엄띄엄(예약에서 만든 -1·0.5, 지운 자리)이어도 아무것도 쓰지 않는다
export function sortPlan(items) {
  const sorted = nearestOrder(items);
  const same = sorted.every((p, i) => p === items[i]);
  return { sorted, updates: same ? [] : orderUpdates(sorted) };
}
