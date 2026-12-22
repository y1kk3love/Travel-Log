import { el, clear, toast, confirmDialog, openModal, icon, linkedText, openLightbox, onSubmit, tabHead, isTouchDevice } from '../ui.js';
import {
  watchReservations, saveReservation, deleteReservation, watchPlaces, watchDays,
  addReservationFile, getReservationFile, deleteReservationFile, FILE_MAX_BYTES, updatePlace, setPlacesLocation,
} from '../db.js';
import { createLocationField } from './place-location.js';
import { parseFlightNumber, airlineName, flightradarUrl, parseRoute, airportCode, flightDuration, airportSuggestions, flightTitle, flightProgress, airportTimeZone } from '../lib/flight.js';
import { placesFromReservation } from '../lib/reservation-place.js';
import { orderForTime } from '../lib/order.js';
import { compressImage } from '../photo.js';
import { diffDays, toDateStr } from '../lib/dates.js';
import { reservationStart, checkoutFor, arrivalFor } from '../lib/date-defaults.js';
import { createDateTimeField } from './date-field.js';
import { safeFileType } from '../lib/file-type.js';
import { linkedIds, chooseLink, linkFields, sharedLocation, sameLocation } from '../lib/reservation-links.js';
import { changedFields, hasChanges } from '../lib/changes.js';
import { enter, skeleton } from '../motion.js';

const FILE_ACCEPT = 'image/*,application/pdf';
const formatSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

const TYPE_LABELS = { flight: '항공', stay: '숙소', food: '식당', etc: '기타' };

export function mount(content, ctx) {
  const { tripId } = ctx;
  // 일정에서 넘어온 예약: 강조는 다시 그릴 때마다 유지하고, 스크롤은 처음 한 번만
  const state = { reservations: [], places: [], days: [], focusId: ctx.reservationId ?? null, scrolled: false, scope: `reservations:${tripId}` }; // 처음 열 때만 차례로, 그 뒤로는 새 예약만
  const main = el('main', { class: 'container reservations-page' });
  content.append(main);
  main.append(skeleton('card', 2));
  const redraw = () => {
    draw(main, tripId, state);
    const target = state.focusId && main.querySelector(`.reservation[data-id="${state.focusId}"]`);
    if (!target) return;
    target.classList.add('active');
    if (!state.scrolled) { state.scrolled = true; target.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  };
  const unsubs = [
    watchReservations(tripId, (r) => { state.reservations = r; redraw(); }, (err) => { console.error(err); toast('예약을 불러오지 못했어요', { kind: 'error' }); }),
    watchPlaces(tripId, (p) => { state.places = p; redraw(); }),
    watchDays(tripId, (d) => { state.days = d; redraw(); }),
  ];
  return () => unsubs.forEach((u) => u());
}

function placeLabel(state, placeId) {
  const place = state.places.find((p) => p.id === placeId);
  if (!place) return null;
  if (place.dayId == null) return `보관함 · ${place.name}`;
  const dayIndex = state.days.findIndex((d) => d.id === place.dayId);
  if (dayIndex < 0) return null; // days 스냅샷이 아직 안 온 첫 렌더에서 "Day 0"을 찍지 않는다
  const order = state.places.filter((p) => p.dayId === place.dayId).findIndex((p) => p.id === place.id);
  return `Day ${dayIndex + 1} · ${order + 1}번 ${place.name}`;
}

function formatDatetime(str) {
  if (!str) return '일시 미정';
  const [d, t] = str.split('T');
  const [, m, day] = d.split('-');
  return `${m}.${day}${t ? ` ${t}` : ''}`;
}

function draw(main, tripId, state) {
  clear(main);
  const sorted = [...state.reservations].sort((a, b) => String(a.datetime ?? '9').localeCompare(String(b.datetime ?? '9')));
  const cards = sorted.map((r) => card(tripId, state, r));
  main.append(
    tabHead({ title: '예약', count: `예약 ${sorted.length}건`, addLabel: '예약 추가', onAdd: () => openDialog(tripId, state) }),
    el('div', { class: 'reservation-list' }, ...cards),
    ...(sorted.length === 0 ? [el('p', { class: 'muted', text: '항공, 숙소, 식당 예약을 적어 두면 여행 중에 바로 찾을 수 있어요.' })] : []));
  enter(state.scope, sorted.map((r, i) => ({ el: cards[i], key: r.id })));
}

function card(tripId, state, r) {
  // 연결된 일정: 여러 개(숙소 기간)면 전부, 하나면 그것
  const linkedEls = linkedIds(r).map((id) => ({ id, label: placeLabel(state, id) })).filter((x) => x.label)
    .map((x, i) => [i ? ' · ' : null, el('a', { href: `#/trip/${tripId}/planner/${x.id}`, class: 'link-accent', text: x.label })]);
  const linked = linkedEls.length ? el('span', {}, ...linkedEls.flat()) : null;
  const actions = () => [
    el('button', { class: 'btn btn-icon btn-sm', 'aria-label': '편집', onClick: () => openDialog(tripId, state, r) }, icon('edit')),
    el('button', {
      class: 'btn btn-icon btn-sm', 'aria-label': '삭제',
      onClick: async () => {
        if (!(await confirmDialog(`'${r.title}' 예약을 삭제할까요?`))) return;
        await deleteReservation(tripId, r.id).catch((err) => { console.error(err); toast('삭제하지 못했어요', { kind: 'error' }); });
      },
    }, icon('trash')),
  ];
  if (r.type === 'flight') return ticketCard(tripId, r, linked, actions);
  if (r.type === 'stay') return keyCard(tripId, r, linked, actions);
  return el('section', { class: 'card reservation', dataset: { id: r.id } },
    el('div', { class: 'reservation-head' },
      el('div', { class: 'reservation-title' },
        el('span', { class: 'badge badge-muted', text: TYPE_LABELS[r.type] ?? '기타' }),
        el('strong', { text: r.title || '(제목 없음)' })),
      el('div', {},
        el('span', { class: 'muted', text: r.checkout ? `${formatDatetime(r.datetime)} → ${formatDatetime(r.checkout)}` : formatDatetime(r.datetime) }),
        ...actions())),
    el('div', { class: 'reservation-grid' },
      ...(r.flightNumber ? [field('편명', el('span', {},
        `${airlineName(parseFlightNumber(r.flightNumber)?.airline) ?? ''} ${r.flightNumber} · `.replace(/^ /, ''),
        el('a', { href: flightradarUrl(r.flightNumber), target: '_blank', rel: 'noopener', class: 'link-accent', text: 'Flightradar24에서 보기' })))] : []),
      field('예약번호', r.code ? el('code', { text: r.code }) : el('span', { class: 'muted', text: '없음' })),
      field('메모', r.note ? el('span', { class: 'pre-wrap' }, linkedText(r.note)) : '—'),
      field('연결된 일정', linked ?? '없음'),
      field('서류', filesField(tripId, r))));
}

// 항공 예약은 탑승권 모양: 위에 색 띠(탑승권·항공사·편명), 본문에 공항 코드와 시각, 아래 줄에 편명·예약번호·비행 시간·연결 일정.
// 스텁(폰은 아래, 넓은 화면은 오른쪽)에 항공사 띠와 메모·Flightradar·서류. 공항 코드는 제목의 "인천 → 후쿠오카" 에서.
function ticketCard(tripId, r, linked, actions) {
  const flight = parseFlightNumber(r.flightNumber);
  // 공항: 정식 칸(출발·도착 공항)을 먼저, 없으면 옛 예약처럼 제목의 "인천 → 후쿠오카" 에서
  const route = r.fromAirport || r.toAirport ? { from: r.fromAirport || null, to: r.toAirport || null } : parseRoute(r.title);
  const airline = airlineName(flight?.airline);
  const timeOf = (dt) => (dt ? String(dt).slice(11, 16) : null);
  const dateOf = (dt) => (dt ? formatDatetime(dt).split(' ')[0] : '');
  const endpoint = (city, dt, label, align) => el('div', { class: `ticket-end ${align}` },
    el('div', { class: 'ticket-k', text: label }),
    el('div', { class: `ticket-code${airportCode(city) ? '' : ' ticket-code-text'}`, text: airportCode(city) ?? (city || '—') }),
    el('div', { class: 'ticket-city', text: airportCode(city) && city ? city : '' }),
    el('div', { class: `ticket-time${dt ? '' : ' muted'}`, text: dt ? `${dateOf(dt)} ${timeOf(dt)}` : '시각 미정' }));
  // 출발·도착은 각 공항의 현지 시각이라 시차가 있으면 공항 시간대로 계산한다 (인천 09:00 → 방콕 13:00 은 6시간)
  const zones = { from: airportTimeZone(route?.from), to: airportTimeZone(route?.to) };
  const duration = flightDuration(r.datetime, r.arrival, zones);
  const cell = (k, v) => el('div', { class: 'ticket-cell' }, el('div', { class: 'ticket-k', text: k }), el('div', { class: 'ticket-v' }, v));
  return el('section', { class: 'card reservation ticket', dataset: { id: r.id } },
    el('div', { class: 'ticket-main' },
      el('div', { class: 'ticket-band' },
        el('span', { class: 'ticket-band-title' }, icon('plane'), '탑승권'),
        el('span', { class: 'ticket-band-right' },
          el('span', { text: flight ? `${airline ?? ''} ${flight.iata}`.trim() : (r.title || '(제목 없음)') }),
          ...actions())),
      el('div', { class: 'ticket-body' },
        el('div', { class: 'ticket-route' },
          endpoint(route?.from, r.datetime, '출발', 'from'),
          flightPlane(r, duration, zones),
          endpoint(route?.to, r.arrival, '도착', 'to')),
        !route ? el('p', { class: 'muted ps-hint', text: '편집에서 출발·도착 공항을 넣으면 공항 코드가 표시돼요' }) : null,
        el('div', { class: 'ticket-cells' },
          cell('편명', flight ? el('span', { class: 'ticket-mono', text: flight.iata }) : el('span', { class: 'muted', text: '—' })),
          cell('예약번호', r.code ? el('span', { class: 'ticket-mono', text: r.code }) : el('span', { class: 'muted', text: '없음' })),
          cell('비행 시간', duration ? el('span', { text: duration }) : el('span', { class: 'muted', text: r.arrival ? '—' : '도착 일시 없음' })),
          cell('연결된 일정', linked ?? el('span', { class: 'muted', text: '없음' }))))),
    el('div', { class: 'ticket-cut' }),
    el('div', { class: 'ticket-stub' },
      el('div', { class: 'ticket-band ticket-band-stub' }, el('span', { text: airline ?? '항공' }), el('span', { class: 'ticket-band-date', text: dateOf(r.datetime) || '일시 미정' })),
      el('div', { class: 'ticket-stub-body' },
        el('div', { class: 'ticket-cell' }, el('div', { class: 'ticket-k', text: '메모' }), el('div', { class: 'ticket-v ticket-memo' }, r.note ? el('span', { class: 'pre-wrap' }, linkedText(r.note)) : el('span', { class: 'muted', text: '—' }))),
        el('div', { class: 'ticket-foot' },
          flight ? el('a', { href: flightradarUrl(flight.iata), target: '_blank', rel: 'noopener', class: 'link-accent', text: 'Flightradar24에서 보기' }) : null,
          filesField(tripId, r)))));
}

// 탑승권 가운데 점선과 비행기. 비행 중(출발~도착 사이)이면 비행기가 진행률만큼 가 있고 "착륙까지 N분"
function flightPlane(r, duration, zones = {}) {
  const p = flightProgress(r.datetime, r.arrival, new Date(), zones);
  const line = el('span', { class: `ticket-line${p ? ' in-flight' : ''}`, style: p ? { '--progress': String(p.ratio) } : {} });
  const label = p ? `착륙까지 ${p.minutesLeft >= 60 ? `${Math.floor(p.minutesLeft / 60)}시간 ${p.minutesLeft % 60}분` : `${p.minutesLeft}분`}` : (duration ?? '');
  return el('div', { class: `ticket-plane${p ? ' in-flight' : ''}` }, line, el('span', { class: p ? 'ticket-inflight' : 'muted', text: label }));
}

// 숙소 예약은 호텔 키카드 모양: 왼쪽 마그네틱 띠, 호텔 이름 크게, 체크인 → 체크아웃과 박 수, 아래 줄에 예약번호·연결 일정·메모·서류
function keyCard(tripId, r, linked, actions) {
  const fmt = (dt) => (dt ? formatDatetime(dt) : null);
  const nights = r.datetime && r.checkout ? diffDays(r.datetime.slice(0, 10), r.checkout.slice(0, 10)) : null;
  const cell = (k, v) => el('div', { class: 'keycard-cell' }, el('div', { class: 'ticket-k', text: k }), el('div', { class: 'ticket-v' }, v));
  return el('section', { class: 'card reservation keycard', dataset: { id: r.id } },
    el('div', { class: 'keycard-stripe' }, el('span', { class: 'keycard-stripe-text', text: 'ROOM KEY' })),
    el('div', { class: 'keycard-body' },
      el('div', { class: 'keycard-top' },
        el('span', { class: 'keycard-brand' }, icon('bed'), '숙소'),
        el('span', { class: 'keycard-actions' }, ...actions())),
      el('div', { class: 'keycard-name', text: r.title || '(제목 없음)' }),
      el('div', { class: 'keycard-dates' },
        el('span', { class: 'keycard-date' }, el('span', { class: 'ticket-k', text: '체크인' }), el('strong', { text: fmt(r.datetime) ?? '미정' })),
        el('span', { class: 'keycard-arrow', text: nights != null && nights > 0 ? `${nights}박` : '→' }),
        el('span', { class: 'keycard-date' }, el('span', { class: 'ticket-k', text: '체크아웃' }), el('strong', { class: r.checkout ? '' : 'muted', text: fmt(r.checkout) ?? '미정' }))),
      el('div', { class: 'keycard-cells' },
        cell('예약번호', r.code ? el('span', { class: 'ticket-mono', text: r.code }) : el('span', { class: 'muted', text: '없음' })),
        cell('연결된 일정', linked ?? el('span', { class: 'muted', text: '없음' })),
        cell('메모', r.note ? el('span', { class: 'pre-wrap' }, linkedText(r.note)) : el('span', { class: 'muted', text: '—' })),
        cell('서류', filesField(tripId, r)))));
}

// 예약 서류: 항공권 PDF·바우처·여권 사본을 붙여 두고 여행 중에 바로 연다 (한 번 연 서류는 오프라인에서도 열린다)
// 올리는 중 표시 (예약 아이디 → 글자). 서류 하나가 올라갈 때마다 목록이 다시 그려져 카드가 새로 만들어지므로,
// 화면 요소가 아니라 여기에 두고 지금 화면의 그 카드에 적는다 (예전에는 둘째 서류부터 진행 표시가 사라졌다)
const uploading = new Map();
function setUploading(tripId, reservationId, text) {
  const key = `${tripId}/${reservationId}`;
  if (text) uploading.set(key, text); else uploading.delete(key);
  document.querySelectorAll(`.reservation[data-id="${reservationId}"] .file-status`).forEach((n) => { n.textContent = text; });
}

function filesField(tripId, r) {
  const files = r.files ?? [];
  const input = el('input', { type: 'file', accept: FILE_ACCEPT, multiple: true, class: 'visually-hidden' });
  const status = el('span', { class: 'muted file-status', 'aria-live': 'polite', text: uploading.get(`${tripId}/${r.id}`) ?? '' });
  input.addEventListener('change', async () => {
    const list = [...input.files];
    input.value = '';
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      setUploading(tripId, r.id, `올리는 중 ${i + 1} / ${list.length}`);
      try {
        const payload = await prepareFile(file);
        await addReservationFile(tripId, r.id, payload);
      } catch (err) {
        console.error(err);
        toast(err?.message === 'too-large' ? `'${file.name}'은(는) 너무 커요. PDF는 ${formatSize(FILE_MAX_BYTES)}까지, 사진은 자동으로 줄여요`
          : err?.message === 'unsupported' ? `'${file.name}'은(는) 사진이나 PDF가 아니에요` : `'${file.name}'을(를) 올리지 못했어요`, { kind: 'error', ms: 5000 });
      }
    }
    setUploading(tripId, r.id, '');
  });
  return el('div', { class: 'file-field' },
    el('div', { class: 'file-chips' },
      ...files.map((f) => el('span', { class: 'file-chip' },
        el('button', { type: 'button', class: 'file-open', title: `${f.name} 열기`, onClick: () => openFile(tripId, f) },
          icon(f.type === 'application/pdf' ? 'file' : 'image'), el('span', { class: 'file-name', text: f.name }), el('span', { class: 'muted', text: formatSize(f.size) })),
        el('button', {
          type: 'button', class: 'btn btn-icon btn-sm', 'aria-label': `${f.name} 삭제`,
          onClick: async () => {
            if (!(await confirmDialog(`'${f.name}' 서류를 삭제할까요?`))) return;
            await deleteReservationFile(tripId, r.id, f).catch((err) => { console.error(err); toast('삭제하지 못했어요', { kind: 'error' }); });
          },
        }, icon('close')))),
      el('button', { type: 'button', class: 'btn btn-sm', onClick: () => input.click() }, icon('plus'), '서류 추가'),
      status),
    input);
}

// 사진은 긴 변 1280px JPEG 로 줄이고, PDF 는 그대로 (문서 한도 안일 때만)
async function prepareFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > FILE_MAX_BYTES) throw new Error('too-large');
    return { name: file.name, type: 'application/pdf', bytes: new Uint8Array(await file.arrayBuffer()) };
  }
  if (file.type.startsWith('image/')) {
    const { bytes } = await compressImage(file);
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', bytes };
  }
  throw new Error('unsupported');
}

const objectUrls = new Map(); // fileId -> object URL (같은 세션에서 다시 열면 재사용)
async function openFile(tripId, meta) {
  try {
    let url = objectUrls.get(meta.id);
    if (!url) {
      const f = await getReservationFile(tripId, meta.id);
      if (!f) { toast('서류를 찾을 수 없어요', { kind: 'error' }); return; }
      url = URL.createObjectURL(new Blob([f.bytes], { type: safeFileType(meta.type, f.type) })); // 적힌 형식을 그대로 믿지 않는다 (HTML 을 PDF 로 꾸민 파일 등)
      objectUrls.set(meta.id, url);
    }
    if (meta.type === 'application/pdf') {
      const win = window.open(url, '_blank', 'noopener');
      if (!win) { const a = el('a', { href: url, download: meta.name }); document.body.append(a); a.click(); a.remove(); }
    } else {
      openLightbox(url);
    }
  } catch (err) { console.error(err); toast('서류를 열지 못했어요', { kind: 'error' }); }
}

function field(label, value) {
  return el('div', { class: 'stat' }, el('span', { class: 'muted', text: label }), el('span', {}, value));
}

function openDialog(tripId, state, existing = null) {
  const type = el('select', { class: 'input', id: 'rs-type' },
    ...Object.entries(TYPE_LABELS).map(([k, v]) => el('option', { value: k, selected: (existing?.type ?? 'etc') === k, text: v })));
  const title = el('input', { class: 'input', id: 'rs-title', value: existing?.title ?? '', placeholder: '비워 두면 항공은 자동으로 채워요' });
  const flight = el('input', { class: 'input', id: 'rs-flight', value: existing?.flightNumber ?? '', placeholder: '예: LJ213', autocomplete: 'off', autocapitalize: 'characters' });
  const flightHint = el('p', { class: 'muted ps-hint rs-flight-hint' });
  // 날짜는 여행 Day 칩으로 고른다 (date-field.js). 새 예약은 종류에 맞는 시작값을 칸에 미리 채운다 (lib/date-defaults.js)
  const dates = state.days.map((d) => d.date).sort();
  const today = toDateStr(new Date());
  // 도착·체크아웃은 사용자가 넣기 전까지 일시를 따라 채운다 (이미 넣은 값은 건드리지 않는다)
  let arrivalFollows = !existing?.arrival;
  let checkoutFollows = !existing?.checkout;
  // 도착은 출발 일시에서 시작할 뿐 실제 도착이 아니므로, 사용자가 고치기 전에는 저장하지 않는다 (탑승권에 출발과 같은 도착이 찍히지 않게)
  const arrivalHint = el('p', { class: 'muted ps-hint rs-arrival-hint', text: '출발 시각에서 시작해요 · 고쳐야 도착으로 저장돼요' });
  const syncArrivalHint = () => { arrivalHint.hidden = !(arrivalFollows && arrival.value); };
  const arrival = createDateTimeField({ id: 'rs-arrival', label: '도착 일시', dates, value: existing?.arrival ?? '', onChange: () => { arrivalFollows = false; syncArrivalHint(); } });
  // 출발·도착 공항: 도시 이름이나 코드. 자동완성 목록은 자주 가는 공항 표에서
  const airportList = el('datalist', { id: 'rs-airports' }, ...airportSuggestions().map((a) => el('option', { value: a.label })));
  const airportValue = (v) => String(v ?? '').replace(/\s*\([A-Z]{3}\)$/, '').split('·')[0].trim(); // "오사카·간사이 (KIX)" → "오사카"
  const fromAirport = el('input', { class: 'input', id: 'rs-from', list: 'rs-airports', value: existing?.fromAirport ?? '', placeholder: '예: 인천', autocomplete: 'off' });
  const toAirport = el('input', { class: 'input', id: 'rs-to', list: 'rs-airports', value: existing?.toAirport ?? '', placeholder: '예: 오사카', autocomplete: 'off' });
  const flightField = el('div', { class: 'field', hidden: (existing?.type ?? 'etc') !== 'flight' },
    el('div', { class: 'form-grid' },
      el('div', { class: 'field' }, el('label', { for: 'rs-from', text: '출발 공항' }), fromAirport),
      el('div', { class: 'field' }, el('label', { for: 'rs-to', text: '도착 공항' }), toAirport)),
    airportList,
    el('label', { for: 'rs-flight', text: '편명' }), flight, flightHint,
    arrival.field, arrivalHint,
    el('p', { class: 'muted ps-hint', text: '일시는 출발 시각. 제목을 비워 두면 "인천 → 오사카 · 진에어 LJ313" 처럼 자동으로 채워요.' }));
  function drawFlightHint() {
    const parsed = parseFlightNumber(flight.value);
    flightHint.replaceChildren();
    if (!parsed) { flightHint.textContent = flight.value.trim() ? '편명 형식이 아니에요 (예: LJ213)' : '편명을 넣으면 항공사 이름이 붙고 Flightradar24로 시간표를 볼 수 있어요'; return; }
    const name = airlineName(parsed.airline);
    flightHint.append(name ? `${name} ${parsed.iata} · ` : `${parsed.iata} (항공사 코드 ${parsed.airline}) · `,
      el('a', { href: flightradarUrl(parsed.iata), target: '_blank', rel: 'noopener', class: 'link-accent', text: 'Flightradar24에서 보기' }));
  }
  flight.addEventListener('input', drawFlightHint);
  type.addEventListener('change', () => {
    flightField.hidden = type.value !== 'flight'; checkoutField.hidden = type.value !== 'stay'; locationBox.hidden = type.value === 'flight';
    // 새 예약에서 일시를 아직 손대지 않았으면 종류에 맞는 시작값으로 (숙소 15:00 · 항공 09:00 · 식당 12:00 · 기타 비움)
    if (!existing && !datetime.touched) { datetime.set(reservationStart(type.value, dates, today)); follow(); syncAuto(); }
  });
  drawFlightHint();
  const datetime = createDateTimeField({
    id: 'rs-datetime', label: '일시', dates, value: existing?.datetime ?? '', presets: ['09:00', '12:00', '15:00', '18:00'],
    onChange: () => { follow(); syncAuto(); },
  });
  // 숙소만: 체크아웃. 있으면 체크인~체크아웃 기간의 Day 마다 일정을 만든다
  const checkout = createDateTimeField({ id: 'rs-checkout', label: '체크아웃', dates, value: existing?.checkout ?? '', presets: ['10:00', '11:00', '12:00'], onChange: () => { checkoutFollows = false; } });
  const checkoutField = el('div', { class: 'field', hidden: (existing?.type ?? 'etc') !== 'stay' },
    checkout.field,
    el('p', { class: 'muted ps-hint', text: '넣으면 체크인 날부터 체크아웃 날까지 날마다 일정(체크인·숙박·체크아웃)이 생겨요' }));
  function follow() {
    if (checkoutFollows) checkout.set(checkoutFor(datetime.value, dates));
    if (arrivalFollows) arrival.set(arrivalFor(datetime.value));
    syncArrivalHint();
  }
  const code = el('input', { class: 'input', id: 'rs-code', value: existing?.code ?? '', placeholder: '예약번호' });
  const note = el('textarea', { class: 'input', id: 'rs-note', rows: '3', placeholder: '좌석, 체크인 시간, 주소 등' });
  note.value = existing?.note ?? '';
  // 지금 연결(숙소 여러 박이면 여러 개). 목록에는 첫 연결이 선택돼 보이고, 그대로 두면 여러 박 연결을 지킨다
  const currentLinks = existing ? linkedIds(existing).filter((id) => state.places.some((p) => p.id === id)) : [];
  // 위치 (항공 말고): 숙소·식당을 장소 창과 같은 검색 칸으로 찾는다. 일정에 만들어지는 장소에 들어가고,
  // 이미 연결된 일정이 있으면 그 장소들(숙소면 날마다의 체크인·숙박·체크아웃)이 모두 이 위치로 바뀐다.
  // 위치는 예약 문서가 아니라 연결된 장소에 저장한다 (지도·동선·날씨가 장소의 위치를 쓴다)
  const initialLoc = sharedLocation(state.places, currentLinks);
  const loc = { lat: initialLoc?.lat ?? null, lng: initialLoc?.lng ?? null, address: initialLoc?.address ?? null, placeId: initialLoc?.placeId ?? null };
  const lastWithCoords = state.places.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)).at(-1);
  const locField = createLocationField({ draft: loc, name: title, near: lastWithCoords ? { lat: lastWithCoords.lat, lng: lastWithCoords.lng } : null, onDirty: () => {} });
  const locationBox = el('div', { class: 'rs-location', hidden: (existing?.type ?? 'etc') === 'flight' },
    locField.field,
    el('p', { class: 'muted ps-hint', text: '일정에 만들어지는 장소에 이 위치가 들어가요. 연결된 일정이 있으면 그 장소들의 위치도 함께 바뀌어요.' }));
  const linked = el('select', { class: 'input', id: 'rs-linked' },
    el('option', { value: '', text: '연결 안 함' }),
    ...state.places.map((p) => el('option', { value: p.id, selected: currentLinks[0] === p.id, text: placeLabel(state, p.id) })));
  // 일시가 있고 연결한 일정이 없으면, 저장할 때 그 날 일정에 장소를 만들어 연결한다 (처음 만들 때만 기본 켜짐)
  const autoAdd = el('input', { type: 'checkbox', id: 'rs-auto', checked: !currentLinks.length });
  const autoField = el('label', { class: 'check-inline', for: 'rs-auto' }, autoAdd, '일정에 자동 추가 (일시의 날짜 Day 에 시각 순서로)');
  const syncAuto = () => { autoField.hidden = !datetime.value || !!linked.value; };
  linked.addEventListener('change', syncAuto);
  if (!existing) { datetime.set(reservationStart(type.value, dates, today)); follow(); } // 기존 예약은 열기만 해서는 아무것도 바꾸지 않는다
  syncAuto(); syncArrivalHint();
  const dialog = el('dialog', {});
  const form = el('form', { method: 'dialog' },
    el('h2', { text: existing ? '예약 편집' : '예약 추가' }),
    el('div', { class: 'dialog-body' },
      el('div', { class: 'field' }, el('label', { for: 'rs-type', text: '종류' }), type),
      datetime.field,
      flightField, checkoutField,
      el('div', { class: 'field' }, el('label', { for: 'rs-title', text: '제목' }), title),
      locationBox,
      el('div', { class: 'field' }, el('label', { for: 'rs-code', text: '예약번호' }), code),
      el('div', { class: 'field' }, el('label', { for: 'rs-note', text: '메모' }), note),
      el('div', { class: 'field' }, el('label', { for: 'rs-linked', text: '연결된 일정' }), linked, autoField)),
    el('div', { class: 'dialog-actions' },
      el('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, '취소'),
      el('button', { type: 'submit', class: 'btn btn-primary' }, existing ? '저장' : '추가')));
  onSubmit(form, async (e) => { // 저장 중 연타 막기
    e.preventDefault();
    const parsedFlight = type.value === 'flight' ? parseFlightNumber(flight.value) : null;
    const isFlight = type.value === 'flight';
    // 날짜만 또는 시각만 넣었으면 저장하지 않고 알린다 (일시는 둘 다 있어야 저장할 수 있어 조용히 사라지면 안 된다)
    const half = [[datetime, '일시'], ...(type.value === 'stay' ? [[checkout, '체크아웃']] : []), ...(isFlight && !arrivalFollows ? [[arrival, '도착 일시']] : [])].find(([f]) => f.missing());
    if (half) {
      const [f, name] = half;
      toast(f.missing() === 'time' ? `${name}의 시각을 넣어 주세요 (비우려면 지우기)` : `${name}의 날짜를 골라 주세요`, { kind: 'error' });
      f.focusMissing();
      return;
    }
    const from = isFlight ? airportValue(fromAirport.value) : '';
    const to = isFlight ? airportValue(toAirport.value) : '';
    // 항공은 제목이 비어 있으면 공항·항공사·편명으로 만든다
    if (isFlight && !title.value.trim()) title.value = flightTitle({ from, to, airline: airlineName(parsedFlight?.airline), iata: parsedFlight?.iata ?? null });
    const data = {
      type: type.value, title: title.value.trim(), datetime: datetime.value || null, code: code.value.trim(), note: note.value,
      fromAirport: from, toAirport: to,
      checkout: type.value === 'stay' && checkout.value ? checkout.value : null,
      arrival: isFlight && !arrivalFollows && arrival.value ? arrival.value : null, // 손대지 않은 도착(출발에서 시작한 값)은 저장하지 않는다
      ...linkFields(chooseLink(currentLinks, linked.value)), flightNumber: parsedFlight ? parsedFlight.iata : null,
    };
    if (!data.title) { toast('제목을 입력해 주세요', { kind: 'error' }); return; }
    const place = !isFlight && loc.lat != null ? { lat: loc.lat, lng: loc.lng, address: loc.address, placeId: loc.placeId } : null;
    try {
      const specs = placesFromReservation(data, state.days, { places: state.places }); // 항공은 여행 장소들과 가까운 공항 좌표를 붙인다
      let newPlaces = [];
      if (!data.linkedPlaceIds.length && data.datetime && autoAdd.checked) {
        // 새로 연결: 해당 Day 마다 시각 순서로 장소를 만들고 전부 연결 (숙소는 기간만큼 여러 개). 예약과 한 배치로 저장한다
        if (!specs.length) toast('그 날짜의 Day 가 없어 일정에는 넣지 않았어요', { ms: 4000 });
        else newPlaces = specs.map((spec) => ({ ...spec, ...(place ?? {}), order: orderForTime(state.places.filter((p) => p.dayId === spec.dayId), spec.time) }));
      } else if (currentLinks.length === 1 && data.linkedPlaceIds.length === 1 && data.linkedPlaceId === currentLinks[0] && data.datetime !== existing.datetime && specs[0]) {
        // 하나짜리 연결에서 일시를 고쳤으면 연결된 일정의 시각(날짜가 바뀌면 Day 도)을 따라 옮긴다. 여러 개짜리는 손대지 않는다
        await updatePlace(tripId, data.linkedPlaceId, { time: specs[0].time, dayId: specs[0].dayId });
      }
      // 있는 예약은 바꾼 필드만 저장한다 (그 사이 동행이 고친 메모·예약번호를 옛 값으로 덮어쓰지 않게)
      const payload = existing ? changedFields(existing, data) : data;
      if (!existing || hasChanges(payload) || newPlaces.length) await saveReservation(tripId, existing?.id ?? null, payload, newPlaces);
      // 위치를 고쳤으면 연결된 일정 장소들(숙소 여러 박이면 전부)도 같은 위치로
      if (place && !newPlaces.length && data.linkedPlaceIds.length && !sameLocation(place, initialLoc)) await setPlacesLocation(tripId, data.linkedPlaceIds, place);
      if (newPlaces.length) {
        const dayNums = newPlaces.map((p) => state.days.findIndex((d) => d.id === p.dayId) + 1);
        toast(newPlaces.length === 1 ? `Day ${dayNums[0]} 일정에 넣었어요` : `Day ${dayNums[0]}~${dayNums[dayNums.length - 1]} 일정에 ${newPlaces.length}개 넣었어요`);
      }
      dialog.close();
    } catch (err) { console.error(err); toast('저장하지 못했어요', { kind: 'error' }); }
  });
  dialog.append(form); openModal(dialog);
  if (!isTouchDevice()) title.focus(); // 폰에서는 키보드가 올라오며 맨 위의 종류·일시를 지나쳐 버린다
}
