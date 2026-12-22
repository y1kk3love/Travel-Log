// 일정 화면의 지도 칸: 이 날만·전체 일정·내 위치, 그리고 폰에서 접기.
// 접어 두면 지도를 만들지 않는다 (지도 로드 1건을 아낀다). 접은 상태는 이 기기에 기억한다.
import { el, icon, toast } from '../ui.js';
import { hasCoords, locateErrorMessage } from '../lib/geo.js';
import { isNote, numbered } from '../lib/timeline.js';
import { isNative } from '../native.js';
import { createMap } from '../map.js';

const FOLD_KEY = 'tl.map.folded';
const readFolded = () => { try { return localStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } };
const storeFolded = (v) => { try { localStorage.setItem(FOLD_KEY, v ? '1' : '0'); } catch { /* 기억 못 해도 접기는 된다 */ } };

export function createPlannerMap(planner) {
  const { tripId, state } = planner;
  const narrow = matchMedia('(max-width: 900px)'); // 넓은 화면에서는 지도가 옆에 있어 접지 않는다 (css 의 같은 경계)
  let folded = readFolded();
  let map = null;
  let showAll = false;
  let lastFitKey = null;
  const hidden = () => folded && narrow.matches;

  const box = el('div', { class: 'map-box' });
  const dayBtn = el('button', { class: 'btn btn-sm map-toggle active', 'aria-pressed': 'true', onClick: () => setShowAll(false) }, '이 날만');
  const allBtn = el('button', { class: 'btn btn-sm map-toggle', 'aria-pressed': 'false', onClick: () => setShowAll(true) }, '전체 일정');
  const locateBtn = el('button', { class: 'btn btn-sm map-toggle map-locate', 'aria-label': '내 위치 보기', onClick: () => toggleLocate() }, icon('crosshair'), '내 위치');
  const foldBtn = el('button', { class: 'btn btn-sm map-toggle map-fold', onClick: () => setFolded(!folded) });
  const area = el('section', { class: 'planner-map' }, box, el('div', { class: 'map-controls' }, dayBtn, allBtn, locateBtn), foldBtn);

  function drawFold() {
    area.classList.toggle('folded', folded);
    foldBtn.setAttribute('aria-expanded', String(!folded));
    foldBtn.replaceChildren(icon(folded ? 'map' : 'up'), folded ? '지도 펼치기' : '지도 접기');
  }
  function setFolded(value) {
    folded = value;
    storeFolded(value);
    if (value) stopLocate();
    drawFold();
    onShown();
  }
  // 펼치거나 넓은 화면으로 바뀌어 지도가 보이게 됐을 때: 없으면 만들고, 접힌 사이 바뀐 일정을 그린다
  function onShown() {
    if (hidden()) return;
    if (!map) {
      map = createMap(box, { pinScope: `pins:${tripId}` });
      map.onSelect((placeId) => planner.highlight(placeId));
    }
    requestAnimationFrame(() => map?.invalidate());
    draw();
  }
  narrow.addEventListener('change', onShown);

  function stopLocate() { map?.locateStop(); locateBtn.classList.remove('active'); }
  function toggleLocate() {
    if (map.isLocating()) { stopLocate(); return; }
    const ok = map.locateStart({
      onError: (err) => {
        locateBtn.classList.remove('active');
        toast(locateErrorMessage(err, { native: isNative() }), { kind: 'error', ms: 6000 });
      },
    });
    if (ok) locateBtn.classList.add('active');
  }

  function setShowAll(value) {
    showAll = value;
    dayBtn.classList.toggle('active', !value);
    allBtn.classList.toggle('active', value);
    dayBtn.setAttribute('aria-pressed', String(!value));
    allBtn.setAttribute('aria-pressed', String(value));
    draw();
  }

  function draw() {
    if (!map || hidden()) return; // 접혀 있으면 펼칠 때 그린다
    const pinsOf = (dayId) => numbered(planner.placesOf(dayId)).filter((p) => !isNote(p));
    const groups = showAll
      ? state.days.map((d, di) => pinsOf(d.id).map((p) => ({ ...p, label: `${di + 1}-${p.label}` })))
      : [pinsOf(state.selectedDayId)];
    // 핀 구성(어느 장소를 어떤 순서로)이 바뀔 때만 시야를 다시 맞춘다. 메모 수정 같은 갱신은 사용자의 확대·이동을 유지한다.
    const extras = planner.poolPlaces().filter(hasCoords);
    const fitKey = [...groups, extras].map((g) => g.filter(hasCoords).map((p) => `${p.id}@${p.lat},${p.lng}`).join(',')).join('|');
    const fit = fitKey !== lastFitKey;
    lastFitKey = fitKey;
    map.setRoutes(groups, { fit, extras });
  }

  drawFold();
  return {
    el: area,
    start: onShown, // 화면에 붙인 뒤 부른다
    draw,
    focus: (placeId) => { if (!hidden()) map?.focus(placeId); },
    destroy: () => { narrow.removeEventListener('change', onShown); map?.destroy(); map = null; },
  };
}
