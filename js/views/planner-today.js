// 오늘 모드: 오늘 Day 를 보고 있으면 다음 목적지 배너를 위에 띄우고, 일정에 "다음"·"지금"을 표시한다.
// 1분마다 다시 부른다 — 일정 목록은 그대로 두어 포커스·스크롤이 흔들리지 않는다.
import { el, icon } from '../ui.js';
import { hasCoords } from '../lib/geo.js';
import { durationText } from '../lib/dates.js';
import { pickNext } from '../lib/timeline.js';
import { directionsLink } from './directions-link.js';

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// places·times 는 같은 순서 (estimateTimes 결과). slot: 배너 자리, list: 일정 목록
export function drawToday({ places, times, slot, list }) {
  const next = pickNext(places, times, nowHHMM());
  slot.replaceChildren(banner(places, times, next));
  list.querySelectorAll('.badge-next').forEach((b) => b.remove());
  list.querySelectorAll('.tl-item').forEach((item) => {
    const i = Number(item.dataset.index);
    item.classList.toggle('tl-next', i === next.nextIndex);
    item.classList.toggle('tl-now', i === next.currentIndex && i !== next.nextIndex);
    if (i === next.nextIndex) item.querySelector('.tl-meta')?.prepend(el('span', { class: 'badge badge-next', text: '다음' }));
  });
}

// 다음 목적지, 남은 시간, 현재 위치에서 길찾기
function banner(places, times, next) {
  if (next.nextIndex == null) {
    return el('div', { class: `today-banner${next.done ? ' done' : ''}` },
      el('strong', { text: next.done ? '오늘 일정을 모두 마쳤어요' : '오늘 일정이에요' }),
      el('span', { class: 'muted', text: next.done ? '수고했어요' : '장소에 시간을 적으면 다음 목적지를 알려드려요' }));
  }
  const p = places[next.nextIndex];
  const { time, estimated } = times[next.nextIndex];
  const [h, m] = time.split(':').map(Number);
  const now = new Date();
  const left = h * 60 + m - (now.getHours() * 60 + now.getMinutes());
  return el('div', { class: 'today-banner' },
    el('div', { class: 'today-banner-text' },
      el('span', { class: 'muted', text: `다음 목적지 · ${time}${estimated ? ' 예상' : ''} · ${durationText(left)} 남음` }),
      el('strong', { text: p.name })),
    hasCoords(p) ? directionsLink({ class: 'btn btn-sm btn-primary', to: p }, icon('navigation'), '여기서 길찾기') : null);
}
