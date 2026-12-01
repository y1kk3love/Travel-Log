// 날짜·시간 칸의 시작값과 계산 (순수 함수, 테스트 대상).
// 기본 달력·다이얼은 빈 칸이면 "지금"에서 시작하므로, 맥락에 맞는 값을 칸에 미리 채운다 (docs/superpowers/specs/2026-12-01-date-time-input-design.md).
// 값 형식은 저장 형식 그대로: 날짜 'YYYY-MM-DD', 시각 'HH:MM', 일시 'YYYY-MM-DDTHH:MM'
import { addDays, parseDate, weekdayKo } from './dates.js';
import { estimateTimes } from './timeline.js';

const DT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
// 예약 종류별 일시 시각. 기타는 정할 수 없어 비운다 (날짜만으로는 일시를 저장할 수 없어 날짜도 비운다)
const START_TIME = { stay: '15:00', flight: '09:00', food: '12:00' };
const CHECKOUT_TIME = '11:00';

// 여행 Day 날짜들(오름차순) 중: 여행 중이면 오늘, 아니면 첫날
export function tripDefaultDate(dates, today) {
  if (!dates?.length) return '';
  return dates.includes(today) ? today : dates[0];
}

export function reservationStart(type, dates, today) {
  const time = START_TIME[type];
  const date = tripDefaultDate(dates, today);
  return time && date ? `${date}T${time}` : '';
}

// 체크인 다음 날 11:00. 다음 날이 여행 마지막 날 뒤면 채우지 않는다 (마지막 날로 자르면 체크인과 같은 날이 된다)
export function checkoutFor(checkin, dates) {
  const m = String(checkin ?? '').match(DT);
  if (!m) return '';
  const next = addDays(m[1], 1);
  const last = dates?.[dates.length - 1];
  if (last && next > last) return '';
  return `${next}T${CHECKOUT_TIME}`;
}

// 항공 도착: 출발과 같은 일시에서 시작한다 (넣는 사람이 고친다)
export function arrivalFor(departure) {
  return DT.test(String(departure ?? '')) ? departure : '';
}

export function splitDateTime(v) {
  const m = String(v ?? '').match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/);
  return { date: m?.[1] ?? '', time: m?.[2] ?? '' };
}

// 날짜와 시각이 둘 다 있어야 일시. 하나만 있으면 빠진 쪽을 알려 준다 (저장 때 조용히 사라지지 않게)
export function joinDateTime(date, time) {
  if (date && time) return { value: `${date}T${time}`, missing: null };
  return { value: '', missing: date ? 'time' : time ? 'date' : null };
}

// 일시에 분을 더한다. 자정을 넘으면 날짜도 넘어간다
export function shiftDateTime(v, minutes) {
  const m = String(v ?? '').match(DT);
  if (!m) return '';
  const [h, mm] = m[2].split(':').map(Number);
  const total = h * 60 + mm + minutes;
  const dayShift = Math.floor(total / 1440);
  const rest = ((total % 1440) + 1440) % 1440;
  const pad = (n) => String(n).padStart(2, '0');
  return `${addDays(m[1], dayShift)}T${pad(Math.floor(rest / 60))}:${pad(rest % 60)}`;
}

// "Day 2 · 2/14 (일)"
export function dayChipLabel(index, date) {
  const d = parseDate(date);
  return `Day ${index + 1} · ${d.getMonth() + 1}/${d.getDate()} (${weekdayKo(date)})`;
}

// 그 날 끝에 새 장소를 붙였을 때의 추정 도착 시각 (앞 장소 시각 + 머무는 시간, 새 장소는 위치를 몰라 걷는 시간 0)
export function newPlaceEstimate(dayPlaces) {
  const times = estimateTimes([...(dayPlaces ?? []), { id: '__new', category: 'sight', time: null, lat: null, lng: null }]);
  return times[times.length - 1]?.time ?? null;
}
