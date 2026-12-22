// 일정 탭: 상태와 구독, 부분들을 잇는 곳. 화면은 부분마다 따로 다시 그린다.
// Day 탭(여기) · 하루 일정(planner-day.js) · 보관함(planner-pool.js) · 지도(planner-map.js) · 끌기(planner-drag.js) · 오늘 배너(planner-today.js)
// 통째로 다시 그리면 Day 탭의 가로 스크롤이 처음으로 돌아가고, 보관함을 접거나 1분마다 시각을 고칠 때도 일정 전체가 새로 만들어진다.
import { el, toast, icon } from '../ui.js';
import { watchDays, watchPlaces, addDay, watchReservations } from '../db.js';
import { formatShort, toDateStr } from '../lib/dates.js';
import { hasCoords } from '../lib/geo.js';
import { newPlaceEstimate } from '../lib/date-defaults.js';
import { estimateTimes } from '../lib/timeline.js';
import { siblingPlaceIds } from '../lib/reservation-links.js';
import { poolPlaces as pooledOf } from '../lib/pool.js';
import { slideDir } from '../lib/motion.js';
import { skeleton } from '../motion.js';
import { refreshAlarms } from '../alarms.js';
import { openPlaceSheet } from './place-sheet.js';
import { takeShareTarget } from './share.js';
import { createDay } from './planner-day.js';
import { createPool } from './planner-pool.js';
import { createPlannerMap } from './planner-map.js';

export function mount(content, ctx) {
  const { tripId } = ctx;
  const state = { days: [], places: [], reservations: [], selectedDayId: null, dragging: false, pending: false, highlightId: null, refocusId: null };
  let focusPlaceId = ctx.placeId ?? null; // 예약 카드 등에서 특정 장소로 들어왔을 때 한 번만
  let pendingOpen = null; // Day 목록이 오기 전에 openSheet 가 불리면 여기 담아 두었다가 연다
  let closeSheet = null;

  const panel = el('section', { class: 'planner-panel' });
  const tabsBox = el('div', { class: 'day-tabs', role: 'group', 'aria-label': '날짜' });
  const placesOf = (dayId) => state.places.filter((p) => p.dayId === dayId);

  // 부분들이 함께 쓰는 것. day·pool·map 은 아래에서 채운다
  const planner = {
    tripId, state, panel, tabsEl: tabsBox, placesOf, redraw, highlight, openSheet,
    // 보관함: 날짜를 정하지 않은 장소, 그리고 지워진 Day 를 가리키는 장소 (어디에도 안 보이지 않게)
    poolPlaces: () => pooledOf(state.places, new Set(state.days.map((d) => d.id))),
  };
  const day = createDay(planner);
  const pool = createPool(planner);
  const map = createPlannerMap(planner);
  Object.assign(planner, { map, poolEl: pool.el });

  const loading = skeleton('row', 4); // Day·장소가 오기 전: 반짝이는 뼈대
  panel.append(loading);
  content.append(el('div', { class: 'planner' }, panel, map.el));
  map.start();

  const unsubs = [
    watchDays(tripId, (days) => {
      state.days = days;
      if (!state.selectedDayId || !days.some((d) => d.id === state.selectedDayId)) {
        // 오늘 모드: 여행 중이면 오늘 Day 를 먼저 연다
        const today = days.find((d) => d.date === toDateStr(new Date()));
        state.selectedDayId = today?.id ?? days[0]?.id ?? null;
      }
      if (pendingOpen && days.length) { const args = pendingOpen; pendingOpen = null; openSheet(args); }
      redraw();
      refreshAlarms(); // 앱 전용: 일정이 바뀌면 알림 다시 예약 (웹에서는 no-op)
    }),
    watchPlaces(tripId, (places) => {
      state.places = places;
      // 예약 카드 등에서 특정 장소로 들어온 경우: 그 장소의 Day를 열고 강조한다 (한 번만)
      const target = focusPlaceId && places.find((p) => p.id === focusPlaceId);
      if (target) { state.selectedDayId = target.dayId; focusPlaceId = null; }
      redraw();
      if (target) { map.focus(target.id); highlight(target.id); }
      refreshAlarms();
    }),
    watchReservations(tripId, (r) => { state.reservations = r; redraw(); }),
  ];

  function redraw() {
    if (state.dragging) { state.pending = true; return; }
    if (loading.isConnected) { loading.remove(); panel.append(tabsBox, day.el, pool.el); }
    drawTabs();
    day.draw();
    pool.draw();
    map.draw();
  }

  function selectDay(dayId) {
    // 뒤 날로 가면 오른쪽에서, 앞 날로 가면 왼쪽에서 일정이 밀려 들어온다
    const dir = slideDir(state.days.findIndex((d) => d.id === state.selectedDayId), state.days.findIndex((d) => d.id === dayId));
    state.selectedDayId = dayId;
    drawTabs();
    day.draw({ dir });
    if (dir) tabsBox.querySelector('.day-tab.active')?.classList.add('pop');
    map.draw();
  }

  function highlight(placeId) {
    state.highlightId = placeId; // 재렌더 후에도 강조가 유지되도록 상태로 둔다
    panel.querySelectorAll('.tl-item').forEach((n) => n.classList.toggle('active', n.dataset.id === placeId));
    panel.querySelector(`.tl-item[data-id="${placeId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- Day 탭: 다시 그려도 가로 스크롤 자리를 지키고, 고른 Day 가 화면 밖이면 보이는 데까지만 옮긴다 ----
  function drawTabs() {
    const left = tabsBox.scrollLeft;
    const today = toDateStr(new Date());
    tabsBox.replaceChildren(
      ...state.days.map((d, i) => el('button', {
        // 지나간 날은 여권 도장처럼 작은 체크 도장
        class: `day-tab${d.id === state.selectedDayId ? ' active' : ''}${d.date < today ? ' stamped' : ''}`, onClick: () => selectDay(d.id),
        'aria-pressed': String(d.id === state.selectedDayId),
      }, el('strong', { text: `Day ${i + 1}` }), el('span', { text: formatShort(d.date) }))),
      el('button', {
        class: 'day-tab day-tab-add', 'aria-label': '날짜 추가',
        onClick: () => addDay(tripId).catch((err) => { console.error(err); toast('날짜를 추가하지 못했어요', { kind: 'error' }); }),
      }, icon('plus')));
    tabsBox.scrollLeft = left;
    const active = tabsBox.querySelector('.day-tab.active');
    if (!active) return;
    const box = tabsBox.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    const pad = 16;
    if (tab.left < box.left + pad) tabsBox.scrollLeft -= box.left + pad - tab.left;
    else if (tab.right > box.right - pad) tabsBox.scrollLeft += tab.right - (box.right - pad);
  }

  // 오늘 Day 를 보고 있으면 1분마다 배너·다음 표시를 갱신한다. 자정을 넘겨 "오늘"이 바뀌었으면 그 날 일정을 다시 그린다
  const minuteTimer = setInterval(() => {
    if (!state.dragging && day.tick()) { drawTabs(); day.draw(); }
  }, 60000);

  // ---- 장소 창 ----
  // 검색 결과를 그 날 마지막 장소(없으면 여행의 아무 장소) 근처로 우선 보여준다
  function nearFor(dayId) {
    const own = placesOf(dayId).filter(hasCoords);
    const p = (own.length ? own : state.places.filter(hasCoords)).at(-1);
    return p ? { lat: p.lat, lng: p.lng } : null;
  }

  function openSheet(args) {
    if (!state.days.length) { pendingOpen = args; return; } // 고정 지연 대신 watchDays 가 도착하면 연다
    const { dayId, dayIndex = state.days.findIndex((d) => d.id === dayId), place = null, kind = 'place', sharedText = null } = args;
    if (closeSheet) closeSheet();
    // 같은 예약(숙소 여러 박)에 연결된 다른 장소: 이 장소의 위치를 고치면 함께 고친다
    const siblings = place ? siblingPlaceIds(state.reservations, place.id).filter((id) => state.places.some((p) => p.id === id)) : [];
    closeSheet = openPlaceSheet({
      tripId, dayId, dayIndex, place, kind, days: state.days, near: nearFor(dayId ?? state.selectedDayId), sharedText, siblings,
      placesNow: () => state.places, estimateFor: (target) => estimateFor(place, target),
    });
  }

  // 시간 칸의 "~14:20" 칩 (장소 창이 고른 Day 마다 묻는다): 지금 있는 날이면 일정에 보이는 추정 도착 시각,
  // 다른 날(새 장소이거나 다른 Day 로 옮김)이면 그 날 끝에 붙였을 때의 추정 (Day 를 옮기면 그 날 맨 뒤로 간다). 보관함은 없음
  function estimateFor(place, dayId) {
    if (!dayId) return null;
    if (place?.dayId === dayId) {
      if (place.time) return null;
      const est = estimateTimes(placesOf(dayId)).find((t) => t.id === place.id);
      return est?.estimated ? est.time : null;
    }
    return newPlaceEstimate(placesOf(dayId).filter((p) => p.id !== place?.id));
  }

  // 공유 화면에서 넘어왔으면 장소 추가 창을 열고 공유 텍스트를 검색창에 붙여넣는다 (앱 전용)
  const share = takeShareTarget();
  if (share && share.tripId === tripId) {
    if (share.dayId) state.selectedDayId = share.dayId;
    openSheet({ dayId: share.dayId, sharedText: share.text });
  }

  // 라우트가 바뀌면(뒤로가기 등) 열려 있던 시트도 닫는다. 안 그러면 떠난 여행에 장소가 저장될 수 있다.
  return () => { unsubs.forEach((u) => u()); clearInterval(minuteTimer); if (closeSheet) closeSheet(); map.destroy(); };
}
