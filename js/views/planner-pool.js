// 일정 화면의 "가고 싶은 곳" 보관함: 날짜 미정 장소. 지도에는 회색 핀으로 같이 보이고, 여기서 바로 Day 에 넣을 수 있다.
// 곳이 많아지면 찾기 어려우므로 분류로 걸러 보고, 지역(교토부·나라현…)별로 묶는다 (lib/pool.js).
import { el, icon, toast, CATEGORY_LABELS, linkedText } from '../ui.js';
import { movePlaceToDay, movePlacesToDay, movePlacesToPool } from '../db.js';
import { formatShort } from '../lib/dates.js';
import { hasCoords } from '../lib/geo.js';
import { isNote } from '../lib/timeline.js';
import { poolCategories, groupPool } from '../lib/pool.js';
import { haptic } from '../motion.js';
import { selectBar, selectBox } from './planner-select.js';

export function createPool(planner) {
  const { tripId, state } = planner;
  const box = el('section', { class: 'pool' });
  let open = true;
  let category = null; // 걸러 보는 분류
  let selecting = false;
  let selected = new Set();

  // "Day에 넣기…" 목록. 고르면 onPick(그 날 아이디, 순서)
  function dayPicker({ label, disabled = false, onPick }) {
    const select = el('select', { class: 'input pool-move', 'aria-label': label, disabled },
      el('option', { value: '', text: 'Day에 넣기…' }),
      ...state.days.map((d, i) => el('option', { value: d.id, text: `Day ${i + 1} · ${formatShort(d.date)}` })));
    select.addEventListener('change', async () => {
      if (!select.value) return;
      try { await onPick(select.value, state.days.findIndex((d) => d.id === select.value)); }
      catch (err) { console.error(err); toast('옮기지 못했어요', { kind: 'error' }); select.value = ''; }
    });
    return select;
  }

  function toggle(id) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    draw();
  }

  function item(p) {
    const name = p.name || '(이름 없음)';
    return el('div', { class: 'pool-item', dataset: { id: p.id } },
      el('button', {
        class: 'tl-body', 'aria-label': selecting ? `${name} 고르기` : null, 'aria-pressed': selecting ? String(selected.has(p.id)) : null,
        onClick: () => { if (selecting) { toggle(p.id); return; } planner.map.focus(p.id); planner.openSheet({ dayId: null, place: p }); },
      },
      el('div', { class: 'tl-meta' }, el('span', { class: 'tag', text: CATEGORY_LABELS[p.category] ?? '기타' }), !hasCoords(p) && !isNote(p) && el('span', { class: 'muted', text: '위치 없음' })),
      el('div', { class: 'tl-name', text: name }),
      p.memo && el('div', { class: 'muted tl-memo' }, linkedText(p.memo, { firstLineOnly: true }))),
      selecting
        ? selectBox({ id: p.id, name, checked: selected.has(p.id), className: 'pool-select', onToggle: () => toggle(p.id) })
        : dayPicker({
          label: `${p.name} 넣을 날짜`,
          onPick: async (dayId) => { await movePlaceToDay(tripId, p.id, dayId); toast(`'${p.name}'을(를) 일정에 넣었어요`); },
        }));
  }

  // 고른 곳을 보관함에 보이는 순서대로 그 날 끝에 넣는다
  async function moveSelected(shown, dayId, dayIndex) {
    const ids = shown.filter((p) => selected.has(p.id)).map((p) => p.id);
    await movePlacesToDay(tripId, ids, dayId);
    haptic('medium');
    selecting = false;
    draw();
    toast(`${ids.length}곳을 Day ${dayIndex + 1}에 넣었어요`, {
      action: { label: '되돌리기', onClick: () => movePlacesToPool(tripId, ids).catch((err) => { console.error(err); toast('되돌리지 못했어요', { kind: 'error' }); }) },
    });
  }

  function draw() {
    const pool = planner.poolPlaces();
    if (selecting && !pool.length) selecting = false;
    const title = el('button', {
      class: 'pool-head', 'aria-expanded': String(open), onClick: () => { open = !open; selecting = false; draw(); },
    }, el('strong', { text: `가고 싶은 곳 ${pool.length}` }), el('span', { class: 'muted', text: open ? '접기' : '펼치기' }));
    if (!open) { box.replaceChildren(title); return; }

    const categories = poolCategories(pool);
    if (category && !categories.some((c) => c.category === category)) category = null; // 그 분류의 마지막 곳이 일정으로 갔다
    const chip = (label, value) => el('button', {
      type: 'button', class: `chip${category === value ? ' active' : ''}`, 'aria-pressed': String(category === value),
      onClick: () => { category = value; draw(); },
    }, label);
    // 분류가 둘 이상일 때만 걸러 보기 칩을 둔다
    const filter = categories.length > 1 ? el('div', { class: 'chips pool-filter', role: 'group', 'aria-label': '분류로 걸러 보기' },
      chip(`전체 ${pool.length}`, null),
      ...categories.map((c) => chip(`${CATEGORY_LABELS[c.category] ?? '기타'} ${c.count}`, c.category))) : null;
    const groups = groupPool(pool, { category });
    const list = el('div', { class: 'pool-list' }, ...groups.flatMap((g) => [
      g.region ? el('h3', { class: 'pool-region', text: `${g.region} ${g.places.length}` }) : null,
      ...g.places.map(item),
    ]));

    let foot;
    if (selecting) {
      const here = new Set(pool.map((p) => p.id));
      selected = new Set([...selected].filter((id) => here.has(id))); // 그 사이 동행이 지우거나 옮긴 것은 뺀다
      const everywhere = groupPool(pool, { category: null }).flatMap((g) => g.places); // 다른 분류에서 고른 것도 함께
      foot = selectBar({
        label: 'Day에 넣을 곳 고르기', unit: '곳', selected,
        ids: groups.flatMap((g) => g.places).map((p) => p.id), // "모두 고르기"는 지금 보이는 분류만
        onChange: (next) => { selected = next; draw(); },
        onCancel: () => { selecting = false; draw(); },
        action: dayPicker({ label: '고른 곳을 넣을 날짜', disabled: !selected.size, onPick: (dayId, i) => moveSelected(everywhere, dayId, i) }),
      });
    } else {
      foot = el('div', { class: 'pool-actions' },
        el('button', { class: 'btn btn-tint', onClick: () => planner.openSheet({ dayId: null }) }, icon('plus'), '보관함에 담기'),
        pool.length > 1 ? el('button', { class: 'btn btn-tint', onClick: () => { selecting = true; selected = new Set(); draw(); } }, icon('check'), '여러 곳 고르기') : null);
    }
    box.replaceChildren(...[title, filter,
      pool.length ? list : el('p', { class: 'muted tl-empty', text: '가고 싶은데 날짜를 아직 못 정한 곳을 담아 두세요. 지도에 회색 핀으로 보여요.' }),
      foot].filter(Boolean));
  }

  return { el: box, draw };
}
