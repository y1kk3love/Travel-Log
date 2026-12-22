// 이미 담은 곳인지 찾기 (순수 함수). 동행이 각자 담다 보면 같은 가게가 두 번 들어간다.
import { hasCoords, distanceKm } from './geo.js';

const SAME_PLACE_KM = 0.05;
const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();

// 구글 장소 ID 가 같으면 같은 곳. 아니면 이름이 같고 50m 안일 때만 (지점이 여러 곳인 가게를 잘못 잡지 않게).
export function findSamePlaces(places, { name = '', placeId = null, lat = null, lng = null }) {
  const spot = { lat, lng };
  return (places ?? []).filter((p) => {
    if (p.category === 'note') return false;
    if (placeId && p.placeId === placeId) return true;
    return hasCoords(spot) && hasCoords(p) && norm(p.name) === norm(name) && distanceKm(p, spot) <= SAME_PLACE_KM;
  });
}

// 어디에 있는지: "보관함" · "Day 1·Day 3" (지워진 Day 를 가리키는 장소는 보관함에 보인다)
export function samePlaceWhere(places, days) {
  const label = (p) => { const i = days.findIndex((d) => d.id === p.dayId); return i < 0 ? '보관함' : `Day ${i + 1}`; };
  return [...new Set(places.map(label))].join('·');
}
