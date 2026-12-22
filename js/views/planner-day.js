// 일정 화면의 하루: 머리(날짜·날씨·더 보기), 오늘 배너, 일정 목록과 이동 구간, 추가 버튼. 끌기는 planner-drag.js.
import { el, icon, toast, confirmDialog, CATEGORY_LABELS, linkedText } from '../ui.js';
import { deleteDay, reorderPlaces, movePlacesToPool } from '../db.js';
import { formatShort, toDateStr } from '../lib/dates.js';
import { legLabel, hasCoords } from '../lib/geo.js';
import { estimateTimes, isNote, numbered } from '../lib/timeline.js';
import { sortPlan, routeKm } from '../lib/route-order.js';
import { weatherLabel, pickDayLocation, forecastWindow } from '../lib/weather.js';
import { linkedIds } from '../lib/reservation-links.js';
import { fetchDailyForecast } from '../weather.js';
import { enter, slideIn, haptic } from '../motion.js';
import { openActionMenu } from './action-menu.js';
import { directionsLink } from './directions-link.js';
import { enableDrag } from './planner-drag.js';
import { selectBar, selectBox } from './planner-select.js';
import { drawToday } from './planner-today.js';

export function createDay(planner) {
  const { tripId, state } = planner;
  const scope = `planner:${tripId}`; // 이 여행을 처음 열 때 일정이 차례로 떠오르고, 그 뒤로는 새로 생긴 장소만
  const box = el('div', { class: 'day-box' });
  let todayView = null; // 오늘 Day 를 그렸을 때: 1분마다 배너·"다음" 표시만 고칠 수 있게 { places, times, slot, list }
  let selecting = false; // "골라서 보관함으로 보내기": 고르는 중인지, 고른 장소·메모
  let selected = new Set();

  // dir: Day 를 바꿔 옆에서 밀려 들어올 방향 (0 이면 그 자리에서 다시 그리기)
  function draw({ dir = 0 } = {}) {
    const dayIndex = state.days.findIndex((d) => d.id === state.selectedDayId);
    const day = state.days[dayIndex];
    todayView = null;
    if (!day) { box.replaceChildren(el('p', { class: 'muted', text: '날짜가 없어요' })); return; }
    if (dir) selecting = false; // 고르기는 그 날 안에서만
    const places = planner.placesOf(day.id);
    const times = estimateTimes(places);
    const slot = el('div', { class: 'today-slot' });
    const list = timeline(places, times);
    box.replaceChildren(dayHead(day, dayIndex, places), slot, ...(selecting ? [poolBar(places)] : []), list,
      selecting ? '' : el('div', { class: 'tl-actions' },
        el('button', { class: 'btn btn-tint', onClick: () => planner.openSheet({ dayId: day.id, dayIndex }) }, icon('plus'), '장소 추가'),
        el('button', { class: 'btn btn-tint', onClick: () => planner.openSheet({ dayId: day.id, dayIndex, kind: 'note' }) }, icon('edit'), '메모 추가')));
    // 오늘 Day 면 지금 시각 기준으로 다음 목적지를 위에 띄우고 항목에 표시한다
    if (day.date === toDateStr(new Date())) { todayView = { places, times, slot, list }; drawToday(todayView); }
    enter(scope, [...list.querySelectorAll('.tl-item')].map((n) => ({ el: n, key: n.dataset.id })), { animate: !dir });
    if (dir) slideIn(list, dir);
    enableDrag(planner, list, places);
  }

  function dayHead(day, dayIndex, places) {
    const title = `Day ${dayIndex + 1} · ${formatShort(day.date)}`;
    const placeCount = places.filter((p) => !isNote(p)).length;
    const weatherEl = el('span', { class: 'muted day-weather' });
    loadWeather(day, weatherEl);
    const removeDay = async () => {
      const notes = places.length - placeCount;
      const what = notes ? `장소 ${placeCount}곳·메모 ${notes}개` : `장소 ${placeCount}곳`;
      if (!(await confirmDialog(`Day ${dayIndex + 1}과 그 날의 ${what}를 삭제할까요?`))) return;
      try { await deleteDay(tripId, day.id); toast('날짜를 삭제했어요'); }
      catch (err) { console.error(err); toast('삭제하지 못했어요', { kind: 'error' }); }
    };
    const last = state.days.length <= 1;
    return el('div', { class: 'day-head' },
      el('span', { class: 'day-title' }, title, weatherEl),
      el('div', { class: 'day-head-right' },
        el('span', { class: 'muted', text: `장소 ${placeCount}곳` }),
        // 날짜 삭제처럼 되돌릴 수 없는 동작은 늘 보이지 않게 "더 보기" 메뉴 안에 둔다
        el('button', {
          class: 'btn btn-icon day-more', 'aria-label': `Day ${dayIndex + 1} 메뉴`, 'aria-haspopup': 'dialog',
          onClick: (e) => openActionMenu({
            title, anchor: e.currentTarget,
            items: [
              // 첫 장소(와 마지막 숙소)는 그대로 두고 나머지를 가까운 곳부터 (lib/route-order.js). 마음에 안 들면 알림에서 되돌린다
              { icon: 'navigation', label: '가까운 순으로 정렬', disabled: placeCount < 3 || places.filter(hasCoords).length < 2, onClick: () => sortNearest(places) },
              { icon: 'check', label: '골라서 보관함으로 보내기', disabled: !places.length, onClick: () => { selecting = true; selected = new Set(); draw(); } },
              { icon: 'trash', label: last ? '이 날 삭제 (마지막 날은 지울 수 없어요)' : '이 날 삭제', danger: true, disabled: last, onClick: removeDay },
            ],
          }),
        }, icon('more'))));
  }

  function timeline(places, times) {
    const list = el('div', { class: 'timeline' });
    let prev = null; // 이동 구간은 장소끼리만 (메모는 건너뜀)
    numbered(places).forEach((p, i) => {
      if (!isNote(p)) {
        if (prev) list.append(leg(prev, p));
        prev = p;
      }
      list.append(timelineItem(p, i, times[i]));
    });
    if (!places.length) list.append(el('p', { class: 'muted tl-empty', text: '아직 장소가 없어요. 아래에서 추가해 보세요.' }));
    return list;
  }

  // 두 장소 사이: 직선거리로 어림한 이동 시간. 실제 길은 옆의 "길찾기" (국내 네이버 지도, 해외 Google 지도)
  function leg(from, to) {
    return el('div', { class: 'tl-leg' }, el('span', { class: 'tl-leg-line' }), el('span', { class: 'muted', text: legLabel(from, to) ?? '' }),
      hasCoords(from) && hasCoords(to) ? directionsLink({ class: 'btn tl-leg-btn', title: `${from.name} → ${to.name} 길찾기`, from, to }, icon('navigation'), '길찾기') : null);
  }

  function timelineItem(p, index, est) {
    if (isNote(p)) {
      return el('div', { class: `tl-item tl-note${p.id === state.highlightId ? ' active' : ''}`, dataset: { id: p.id, index: String(index) } },
        el('div', { class: 'tl-num tl-num-note' }, icon('edit')),
        el('div', { class: 'tl-body' },
          // 항목 전체를 누르는 투명 버튼 + 그 위의 링크 (버튼 안에 링크를 넣으면 잘못된 중첩이라 화면 낭독기·키보드가 헷갈린다)
          el('button', { type: 'button', class: 'tl-open', 'aria-label': `메모 ${p.name || '(내용 없음)'} ${selecting ? '고르기' : '열기'}`, onClick: () => { if (selecting) { toggleSelect(p); return; } planner.highlight(p.id); planner.openSheet({ dayId: p.dayId, place: p, kind: 'note' }); } }),
          el('div', { class: 'tl-meta' }, p.time && el('span', { class: 'muted', text: p.time }), el('span', { class: 'tag', text: '메모' })),
          el('div', { class: 'tl-name tl-note-text', text: p.name || '(내용 없음)' }),
          p.memo && el('div', { class: 'muted tl-memo' }, linkedText(p.memo, { firstLineOnly: true }))),
        selecting ? checkBox(p) : el('button', { class: 'btn btn-icon drag-handle', 'aria-label': `${p.name || '메모'} 순서 옮기기, 위아래 화살표` }, icon('drag')));
    }
    const timeEl = p.time ? el('span', { class: 'muted', text: p.time })
      : est?.estimated ? el('span', { class: 'muted tl-est', title: '앞 장소의 시간·머무는 시간·이동 시간으로 추정', text: `도착 ~${est.time}` }) : null;
    return el('div', { class: `tl-item${p.id === state.highlightId ? ' active' : ''}`, dataset: { id: p.id, index: String(index) } },
      el('div', { class: 'tl-num', text: p.label }),
      el('div', { class: 'tl-body' },
        el('button', { type: 'button', class: 'tl-open', 'aria-label': `${p.name || '(이름 없음)'} ${selecting ? '고르기' : '열기'}`, onClick: () => { if (selecting) { toggleSelect(p); return; } planner.map.focus(p.id); planner.highlight(p.id); planner.openSheet({ dayId: p.dayId, place: p }); } }),
        el('div', { class: 'tl-meta' },
          timeEl,
          el('span', { class: 'tag', text: CATEGORY_LABELS[p.category] ?? '기타' }),
          p.stayMinutes ? el('span', { class: 'muted', text: `${p.stayMinutes}분` }) : null,
          p.photoCount > 0 ? el('span', { class: 'tag', text: `사진 ${p.photoCount}` }) : null,
          ...state.reservations.filter((r) => linkedIds(r).includes(p.id)).map((r) => el('a', {
            class: 'badge badge-link', href: `#/trip/${tripId}/reservations/${r.id}`, title: r.title, text: '예약 ›',
          }))),
        el('div', { class: 'tl-name', text: p.name || '(이름 없음)' }),
        p.memo && el('div', { class: 'muted tl-memo' }, linkedText(p.memo, { firstLineOnly: true }))),
      selecting ? checkBox(p) : el('button', { class: 'btn btn-icon drag-handle', 'aria-label': `${p.name || '장소'} 순서 옮기기, 위아래 화살표` }, icon('drag')));
  }

  async function sortNearest(places) {
    const { sorted, updates } = sortPlan(places); // 순서가 그대로면 updates 는 비어 있다
    if (!updates.length) { toast('이미 가까운 순이에요'); return; }
    const original = places.map((p) => ({ id: p.id, order: p.order })); // 되돌리기용 (원래 order 그대로)
    try {
      await reorderPlaces(tripId, updates);
      haptic('medium');
      toast(`가까운 순으로 정렬했어요 · 이동 ${routeKm(places).toFixed(1)}km → ${routeKm(sorted).toFixed(1)}km`, {
        action: {
          label: '되돌리기',
          onClick: () => reorderPlaces(tripId, original).catch((err) => { console.error(err); toast('되돌리지 못했어요', { kind: 'error' }); }),
        },
      });
    } catch (err) { console.error(err); toast('정렬하지 못했어요', { kind: 'error' }); }
  }

  // ---- 골라서 보관함으로: 그 날 장소·메모를 체크해 한 번에 보관함(날짜 미정)으로 ----
  function poolBar(places) {
    const ids = places.map((p) => p.id);
    selected = new Set([...selected].filter((id) => ids.includes(id))); // 그 사이 동행이 지우거나 옮긴 것은 뺀다
    return selectBar({
      label: '보관함으로 보낼 것 고르기', unit: '개', ids, selected,
      onChange: (next) => { selected = next; draw(); },
      onCancel: () => { selecting = false; draw(); },
      action: el('button', {
        type: 'button', class: 'btn btn-sm btn-primary', disabled: !selected.size,
        onClick: async () => {
          const chosen = ids.filter((id) => selected.has(id)); // 그 날 순서대로
          try {
            await movePlacesToPool(tripId, chosen);
            selecting = false;
            draw();
            toast(`${chosen.length}개를 보관함으로 옮겼어요`);
          } catch (err) { console.error(err); toast('옮기지 못했어요', { kind: 'error' }); }
        },
      }, '보관함으로'),
    });
  }
  const toggleSelect = (p) => { if (selected.has(p.id)) selected.delete(p.id); else selected.add(p.id); draw(); };
  // 고르기 모드의 체크 칸 (끌기 손잡이 자리). 항목을 눌러도 체크된다
  const checkBox = (p) => selectBox({ id: p.id, name: p.name || (isNote(p) ? '메모' : '장소'), checked: selected.has(p.id), onToggle: () => toggleSelect(p) });

  // 오늘부터 15일 안의 날짜만, 그 날 첫 장소 위치로 예보를 받는다 (없으면 표시 안 함)
  async function loadWeather(day, target) {
    if (!forecastWindow([day.date], toDateStr(new Date())).length) return;
    const loc = pickDayLocation(state.places, day.id);
    if (!loc) return;
    try {
      const daily = await fetchDailyForecast(loc.lat, loc.lng, day.date, day.date);
      const w = daily[day.date];
      if (w && target.isConnected) target.textContent = ` · ${weatherLabel(w.code)} ${w.tmax}°/${w.tmin}°`;
    } catch (err) { console.warn('weather', err); }
  }

  return {
    el: box,
    draw,
    // 1분마다: 배너·다음 표시만 고친다. 자정을 넘겨 "오늘"이 바뀌었으면 true (부른 쪽이 탭까지 다시 그린다)
    tick() {
      const day = state.days.find((d) => d.id === state.selectedDayId);
      if ((day?.date === toDateStr(new Date())) !== !!todayView) return true;
      if (todayView) drawToday(todayView);
      return false;
    },
  };
}
