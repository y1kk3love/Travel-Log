// 날짜·시각 입력 조각 (예약·지출·장소 창이 쓴다).
// 폰의 기본 달력·다이얼은 늘 "지금"에서 시작해 몇 달 뒤 여행 날짜까지 멀리 돌려야 했다. 그래서
// - 날짜는 여행 Day 칩("Day 2 · 2/14 (일)")으로 고르고, 여행 밖 날짜만 "다른 날"을 눌러 기본 달력으로
// - 시각은 기본 다이얼 그대로 두고, 아래에 빠른 칩(자주 쓰는 시각, 추정 시각, +30분 · +1시간)
// 값은 저장 형식 그대로: 날짜 'YYYY-MM-DD', 일시 'YYYY-MM-DDTHH:MM', 시각 'HH:MM'.
// set() 은 프로그램이 넣는 시작값이라 touched 를 바꾸지 않는다. 사용자가 고르거나 고치면 touched 가 되고 onChange 가 불린다.
import { el } from '../ui.js';
import { dayChipLabel, splitDateTime, joinDateTime, shiftDateTime } from '../lib/date-defaults.js';
import { addMinutes } from '../lib/timeline.js';
import { parseDate } from '../lib/dates.js';
import { platformOf } from '../lib/directions.js';

const shortDate = (date) => { const d = parseDate(date); return `${d.getMonth() + 1}/${d.getDate()}`; };
const fire = (input) => input.dispatchEvent(new Event('input', { bubbles: true })); // 폼의 "고침" 표시도 따라오게

// 아이폰 사파리는 비어 있는 날짜·시각 칸을 글자 없는 빈 상자로 그린다. 무엇을 하는 칸인지 알게 안내 글자를 붙인다
// (css: .input[data-hint]). 돌려주는 함수는 프로그램이 값을 넣은 뒤에 부른다 (그때는 input 이벤트가 없다)
export function emptyHint(input) {
  if (platformOf({ ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints }) !== 'ios') return () => {};
  const text = input.type === 'date' ? '날짜 선택' : '시각 선택';
  const sync = () => { if (input.value) delete input.dataset.hint; else input.dataset.hint = text; };
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  sync();
  return sync;
}

// 칩 줄을 다시 그릴 때 키보드 포커스를 지킨다: 누른 칩이 새 칩으로 바뀌어도 같은 칩(data-key)으로 돌려준다
function redrawKeepingFocus(row, children, fallback = null) {
  const key = row.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  row.replaceChildren(...children);
  if (key == null) return;
  const same = [...row.children].find((c) => c.dataset.key === key);
  (same ?? fallback)?.focus({ preventScroll: true });
}

// 고른 칩이 가로 스크롤 밖이면 보이게 민다 (세로로는 움직이지 않는다). 그린 뒤 한 박자 뒤에 (붙이거나 펼친 뒤에야 위치를 안다)
function revealActive(row) {
  requestAnimationFrame(() => {
    const on = row.querySelector('.chip.active');
    if (!on || row.hidden || !row.clientWidth) return;
    const r = row.getBoundingClientRect(), c = on.getBoundingClientRect();
    if (c.left < r.left) row.scrollLeft -= r.left - c.left + 16;
    else if (c.right > r.right) row.scrollLeft += c.right - r.right + 16;
  });
}

// Day 칩 줄 + "다른 날"(누르면 같은 칸 안에 기본 달력 칸이 펼쳐진다). dates: 여행 Day 날짜들(오름차순)
function dayChips({ id, dates, value, onPick }) {
  let current = value || '';
  let otherOpen = false;
  const row = el('div', { class: 'day-chips' });
  const other = el('input', { class: 'input dt-other', id: `${id}-other`, type: 'date', 'aria-label': '다른 날짜' });
  const syncHint = emptyHint(other);
  other.addEventListener('change', () => onPick(other.value)); // 비우면 날짜도 비운다 (칸은 빈데 옛 날짜가 저장되지 않게)
  function draw() {
    const inTrip = dates.includes(current);
    const outside = !!current && !inTrip;
    redrawKeepingFocus(row, [
      ...dates.map((d, i) => el('button', {
        type: 'button', class: `chip day-chip${current === d ? ' active' : ''}`, 'aria-pressed': String(current === d), dataset: { date: d, key: d },
        onClick: () => { otherOpen = false; onPick(d); },
      }, dayChipLabel(i, d))),
      el('button', {
        type: 'button', class: `chip day-chip-other${outside ? ' active' : ''}`, 'aria-pressed': String(outside), dataset: { key: 'other' },
        onClick: () => {
          otherOpen = true; draw(); other.focus();
          try { other.showPicker?.(); } catch { /* 지원하지 않거나 막히면 칸만 펼친다 */ }
        },
      }, outside ? `다른 날 · ${shortDate(current)}` : '다른 날')]);
    row.hidden = !dates.length; // Day 가 없으면(여행 정보를 아직 못 받음) 기본 달력 칸만
    other.hidden = !(otherOpen || outside || !dates.length);
    if (document.activeElement !== other) { other.value = current; syncHint(); }
    revealActive(row);
  }
  draw();
  return {
    el: [row, other],
    get value() { return current; },
    set(v) { current = v || ''; draw(); },
  };
}

// 날짜만 칸 (지출 날짜 등). "지우기"는 이름 줄 오른쪽에 (값이 있을 때만) — 날짜 없이도 저장할 수 있다
export function createDateField({ id, label, dates = [], value = '', onChange = null }) {
  let touched = false;
  const pick = (d) => { touched = true; chips.set(d); syncClear(); onChange?.(d); };
  const chips = dayChips({ id, dates, value, onPick: pick });
  const clearBtn = el('button', { type: 'button', class: 'btn btn-sm dt-clear', onClick: () => pick('') }, '지우기');
  const syncClear = () => { clearBtn.hidden = !chips.value; };
  syncClear();
  const group = el('div', { class: 'date-field', id, role: 'group', 'aria-labelledby': `${id}-label` }, chips.el);
  const field = el('div', { class: 'field' },
    el('div', { class: 'date-field-head' }, el('label', { id: `${id}-label`, text: label }), clearBtn),
    group);
  return {
    field,
    get value() { return chips.value; },
    set(v) { chips.set(v); syncClear(); },
    get touched() { return touched; },
  };
}

// 시각 입력 아래 빠른 칩: 추정 시각("~14:20", 비어 있을 때만), 자주 쓰는 시각, 값이 있으면 +30분 · +1시간.
// shift(분) 를 주면 +30분 · +1시간을 그쪽에 맡긴다 (날짜+시각 칸은 자정을 넘으면 날짜도 넘긴다)
// setEstimate(): 기준이 바뀌면(장소 창에서 Day 를 바꿈) 추정 시각도 바꾼다
export function createQuickTimes({ input, presets = [], estimate = null, shift = null }) {
  const row = el('div', { class: 'quick-times' });
  const pick = (t) => { input.value = t; fire(input); };
  const add = (minutes) => {
    if (shift) shift(minutes);
    else input.value = addMinutes(input.value, minutes);
    fire(input);
  };
  const chip = (text, onClick, title = null) => el('button', { type: 'button', class: 'chip', title, dataset: { key: text }, onClick }, text);
  const syncHint = emptyHint(input);
  function draw() {
    const has = !!input.value;
    syncHint();
    // 누른 칩이 사라지면(추정 칩) 시각 칸으로 포커스를 돌린다
    redrawKeepingFocus(row, [
      ...(estimate && !has ? [chip(`~${estimate}`, () => pick(estimate), '앞 장소의 시간·머무는 시간으로 추정한 도착 시각')] : []),
      ...presets.map((t) => el('button', { type: 'button', class: `chip${input.value === t ? ' active' : ''}`, 'aria-pressed': String(input.value === t), dataset: { key: t }, onClick: () => pick(t) }, t)),
      ...(has ? [chip('+30분', () => add(30)), chip('+1시간', () => add(60))] : [])], input);
    row.hidden = !row.childElementCount;
  }
  input.addEventListener('input', draw);
  draw();
  return { el: row, redraw: draw, setEstimate(t) { estimate = t; draw(); } };
}

// 날짜+시각 칸 (예약 일시·체크아웃·도착). 둘 다 있어야 값이 되고, 하나만 있으면 missing() 이 빠진 쪽을 알려 준다
export function createDateTimeField({ id, label, dates = [], value = '', presets = [], onChange = null }) {
  const parts = splitDateTime(value);
  let touched = false;
  const time = el('input', { class: 'input', id: `${id}-time`, type: 'time', value: parts.time, 'aria-label': `${label} 시각` });
  const clearBtn = el('button', {
    type: 'button', class: 'btn btn-sm dt-clear',
    onClick: () => { chips.set(''); time.value = ''; fire(time); },
  }, '지우기');
  const syncClear = () => { clearBtn.hidden = !chips.value && !time.value; };
  const chips = dayChips({
    id, dates, value: parts.date,
    onPick: (d) => {
      chips.set(d);
      fire(time); // 날짜만 골라도 바뀐 것으로 (빠른 칩·지우기·onChange 를 한 곳에서)
    },
  });
  const quick = createQuickTimes({
    input: time, presets,
    shift: (minutes) => {
      if (chips.value && time.value) {
        const next = splitDateTime(shiftDateTime(`${chips.value}T${time.value}`, minutes));
        chips.set(next.date); time.value = next.time;
      } else time.value = addMinutes(time.value, minutes);
    },
  });
  const api = {
    field: null,
    get value() { return joinDateTime(chips.value, time.value).value; },
    missing() { return joinDateTime(chips.value, time.value).missing; },
    set(v) { const p = splitDateTime(v); chips.set(p.date); time.value = p.time; quick.redraw(); syncClear(); },
    get touched() { return touched; },
    // 빠진 쪽으로 눈길을 보낸다 (시각이면 입력 칸, 날짜면 칩 줄)
    focusMissing() {
      if (api.missing() === 'time') time.focus();
      else api.field.querySelector('.day-chip, .dt-other:not([hidden])')?.focus();
    },
  };
  time.addEventListener('input', () => { touched = true; syncClear(); onChange?.(api.value); });
  syncClear();
  const group = el('div', { class: 'date-field', id, role: 'group', 'aria-labelledby': `${id}-label` },
    chips.el,
    el('div', { class: 'dt-time-row' }, time, clearBtn),
    quick.el);
  api.field = el('div', { class: 'field' }, el('label', { id: `${id}-label`, text: label }), group);
  return api;
}
