import { el, clear, toast, openModal, icon, onSubmit } from '../ui.js';
import { emptyHint } from './date-field.js';
import { topbar } from './topbar.js';
import { watchTrips, createTrip, tripStats, coverBytes, myAllowedEntry } from '../db.js';
import { bytesToObjectUrl } from '../photo.js';
import { tripStatus, formatStatus, formatRange, toDateStr, dayList } from '../lib/dates.js';
import { canCreateTrips, canEditTripInfo } from '../lib/members.js';
import { auth } from '../firebase.js';
import { isSiteOwner } from '../auth.js';
import { navigate } from '../router.js';
import { appDownloadCard } from './app-download.js';
import { stampLabel } from '../lib/stamp.js';
import { coverHue } from '../lib/trip-color.js';
import { enter, countUp, growBar, skeleton } from '../motion.js';
import { morphFromCard, morphArrive } from '../morph.js';

export function render(container) {
  const main = el('main', { class: 'container trips-page' });
  container.append(topbar(), main);
  main.append(skeleton('card', 2)); // 첫 목록이 오기 전: 반짝이는 뼈대
  // 앱을 처음 열 때 카드가 차례로 떠오르고, 그 뒤로는 새로 생긴 여행만 (돌아올 때는 화면 전환이 움직임을 맡는다)
  const scope = 'home';
  // 새 여행 버튼: 사이트 주인은 바로, 초대 계정은 "여행 만들기"가 켜져 있으면 (초대 목록 항목을 한 번 읽는다)
  let trips = null;
  const perm = { canCreate: isSiteOwner(auth.currentUser) };
  if (!perm.canCreate) myAllowedEntry().then((allowed) => { perm.canCreate = canCreateTrips({ isSiteOwner: false, allowed }); if (trips) draw(main, trips, perm, scope); });
  const unsub = watchTrips(
    (t) => { trips = t; draw(main, trips, perm, scope); },
    (err) => {
      console.error(err);
      if (err.code === 'permission-denied') toast('여행 목록을 볼 권한이 없어요. 잠시 뒤 다시 열어 보세요', { kind: 'error', ms: 6000 });
      else toast('여행 목록을 불러오지 못했어요', { kind: 'error' });
    },
  );
  return () => unsub();
}

function draw(main, trips, perm, scope) {
  clear(main);
  const today = toDateStr(new Date());
  const withStatus = trips.map((t) => ({ ...t, status: tripStatus(t.startDate, t.endDate, today) }));
  const upcoming = withStatus.filter((t) => t.status.kind !== 'after').sort((a, b) => a.startDate.localeCompare(b.startDate));
  const past = withStatus.filter((t) => t.status.kind === 'after');
  const canCreate = perm.canCreate; // 새 여행: 사이트 주인 또는 "여행 만들기"가 켜진 초대 계정
  const upcomingCards = upcoming.map(featureCard);
  const pastCards = past.map(smallCard);

  main.append(
    el('div', { class: 'page-head' },
      el('div', {},
        el('h1', { text: '내 여행' }),
        el('p', { class: 'muted', text: `다가오는 여행 ${upcoming.length}개 · 지난 여행 ${past.length}개` })),
      canCreate ? el('button', { class: 'btn btn-primary', onClick: openNewTripDialog }, icon('plus'), '새 여행') : null),
    section('다가오는 여행', upcomingCards, canCreate ? '아직 계획한 여행이 없어요. 새 여행을 만들어 보세요.' : '초대받은 여행이 여기에 보여요.'),
    section('지난 여행', pastCards, '지난 여행이 없어요.'),
  );
  enter(scope, [...upcoming, ...past].map((t, i) => ({ el: [...upcomingCards, ...pastCards][i], key: t.id })));
  const download = appDownloadCard(); // 웹에서만: 최신 APK 링크 (앱 안에서는 null → append 하면 글자 "null" 이 찍히므로 걸러 낸다)
  if (download) main.append(download);
}

function section(title, cards, emptyText) {
  return el('section', { class: 'trips-section' },
    el('h2', { class: 'section-title', text: title }),
    cards.length ? el('div', { class: title === '지난 여행' ? 'trips-grid' : 'trips-list' }, cards)
      : el('p', { class: 'muted', text: emptyText }));
}

function cover(trip, className) {
  const bytes = coverBytes(trip);
  if (bytes) {
    const url = bytesToObjectUrl(bytes);
    return el('img', { class: className, src: url, alt: '', onLoad: () => URL.revokeObjectURL(url) });
  }
  // 대표 사진이 없으면 여행마다 다른 색 바탕 (lib/trip-color.js). 고칠 수 있는 사람에게만 위쪽에 작게 안내한다
  // (가운데에 두면 폰에서 D-day·동행 태그와 겹쳤다)
  return el('div', { class: `${className} cover-empty`, style: `--cover-hue: ${coverHue(trip.id)}` },
    canEditTripInfo(trip, auth.currentUser, isSiteOwner(auth.currentUser)) ? el('span', { class: 'cover-hint', text: '여행 화면 ⋯ 에서 대표 사진을 넣을 수 있어요' }) : null);
}

function membersTag(trip) {
  const n = (trip.memberEmails ?? []).length;
  return n > 1 ? el('span', { class: 'tag', text: `동행 ${n}명` }) : null;
}

// 여행 삭제는 여행 화면의 "더 보기" 메뉴에 있다 (홈 카드마다 휴지통이 있으면 어수선하고 잘못 누르기 쉽다)

function featureCard(trip) {
  const stats = el('div', { class: 'trip-stats' });
  const bar = el('div', { class: 'progress' }, el('div', { style: { width: '0%' } }));
  tripStats(trip.id).then((s) => {
    if (!s) return;
    clear(stats);
    // 숫자는 이전 값에서 새 값으로 세어 올라간다 (토스식), 막대는 이전 너비에서 늘어난다
    const plan = el('strong'), check = el('strong'), resv = el('strong');
    stats.append(stat('일정', plan), stat('체크리스트', check), stat('예약', resv));
    countUp(plan, `${trip.id}:plan`, [s.days, s.places], ([d, p]) => `${d}일 · 장소 ${p}곳`);
    countUp(check, `${trip.id}:check`, [s.checklistDone, s.checklistTotal], ([d, t]) => `${d} / ${t} 완료`);
    countUp(resv, `${trip.id}:resv`, [s.reservations], ([r]) => `${r}건`);
    growBar(bar.firstChild, `${trip.id}:bar`, s.checklistTotal ? Math.round((s.checklistDone / s.checklistTotal) * 100) : 0);
  });
  // 사진 위에 제목·날짜를 얹고, 아래 흰 면에 일정·체크·예약 숫자
  // 누르면 이 카드의 제목이 여행 화면의 큰 제목으로 이어져 움직인다 (js/morph.js)
  const title = el('h2', { class: 'trip-title', text: trip.title });
  morphArrive(title, trip.id, 'trips'); // 여행 화면에서 돌아올 때 큰 제목이 이 제목으로
  return el('a', { href: `#/trip/${trip.id}`, class: 'card trip-feature', onClick: () => morphFromCard(title, trip.id) },
    el('div', { class: 'trip-feature-cover-wrap' },
      cover(trip, 'trip-feature-cover'),
      el('div', { class: 'trip-feature-overlay' },
        el('div', { class: 'trip-meta' },
          el('span', { class: 'badge', text: formatStatus(trip.status) }),
          membersTag(trip)),
        title,
        el('span', { class: 'muted', text: formatRange(trip.startDate, trip.endDate) }))),
    el('div', { class: 'trip-feature-body' }, stats, bar));
}

function stat(label, value) {
  return el('div', { class: 'stat' }, el('span', { class: 'muted', text: label }), value);
}

// 지난 여행: 사진 모서리에 여권 도장 (도시 · 연월)
function passportStamp(trip) {
  const { city, date } = stampLabel(trip);
  return el('div', { class: 'stamp', 'aria-hidden': 'true' },
    el('span', { class: 'stamp-ring' }), el('span', { class: 'stamp-ink' }),
    el('span', { class: 'stamp-city', text: city }), el('span', { class: 'stamp-date', text: date }));
}

function smallCard(trip) {
  const title = el('h3', { text: trip.title });
  morphArrive(title, trip.id, 'trips');
  return el('a', { href: `#/trip/${trip.id}`, class: 'card trip-small', onClick: () => morphFromCard(title, trip.id) },
    el('div', { class: 'trip-small-cover-wrap' }, cover(trip, 'trip-small-cover')),
    el('div', { class: 'trip-small-body' },
      passportStamp(trip),
      title,
      el('p', { class: 'muted trip-small-sub' }, formatRange(trip.startDate, trip.endDate), ' ', membersTag(trip))));
}

function openNewTripDialog() {
  const title = el('input', { class: 'input', id: 'nt-title', required: true, placeholder: '예: 오사카 · 교토' });
  const start = el('input', { class: 'input', id: 'nt-start', type: 'date', required: true });
  const end = el('input', { class: 'input', id: 'nt-end', type: 'date', required: true });
  emptyHint(start); emptyHint(end);
  const dialog = el('dialog', {});
  const form = el('form', { method: 'dialog' },
    el('h2', { text: '새 여행' }),
    el('div', { class: 'dialog-body' },
      el('div', { class: 'field' }, el('label', { for: 'nt-title', text: '여행 이름' }), title),
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { for: 'nt-start', text: '시작일' }), start),
        el('div', { class: 'field' }, el('label', { for: 'nt-end', text: '종료일' }), end))),
    el('div', { class: 'dialog-actions' },
      el('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, '취소'),
      el('button', { type: 'submit', class: 'btn btn-primary' }, '만들기')));
  onSubmit(form, async (e) => { // 저장 중 연타 막기
    e.preventDefault();
    if (dayList(start.value, end.value).length === 0) {
      toast('종료일은 시작일보다 빠를 수 없어요', { kind: 'error' });
      return;
    }
    try {
      const id = await createTrip({ title: title.value, startDate: start.value, endDate: end.value });
      dialog.close();
      navigate(`/trip/${id}`);
    } catch (err) {
      console.error(err);
      toast('여행을 만들지 못했어요', { kind: 'error' });
    }
  });
  dialog.append(form);
  openModal(dialog);
  title.focus();
}
