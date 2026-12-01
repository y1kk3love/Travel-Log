import { el, clear, toast, confirmDialog, openModal, linkedText, onSubmit, tabHead } from '../ui.js';
import { watchTrip, watchExpenses, addExpense, updateExpense, deleteExpense, setTripRates, getProfiles } from '../db.js';
import { CURRENCIES, EXPENSE_CATEGORIES, summarize, settle, toKRW, formatKRW, formatAmount, TRANSFER, isTransfer, transferParties, defaultReceiver } from '../lib/expenses.js';
import { fetchKrwRates } from '../rates.js';
import { displayNameFor } from '../lib/profile.js';
import { changedFields, hasChanges } from '../lib/changes.js';
import { formatShort, toDateStr, dayList } from '../lib/dates.js';
import { tripDefaultDate } from '../lib/date-defaults.js';
import { createDateField } from './date-field.js';
import { auth } from '../firebase.js';
import { enter, countUp, skeleton } from '../motion.js';

// 지출 탭: 손으로 적는 가계부 + 동행 정산. 결제 수단 연동 없음.
export function mount(content, ctx) {
  const { tripId } = ctx;
  const state = { trip: ctx.trip ?? null, expenses: [], profiles: {}, ratesFetched: false, scope: `expenses:${tripId}` }; // 처음 열 때만 차례로, 그 뒤로는 새 지출만
  const main = el('main', { class: 'container expenses-page' });
  content.append(main);
  main.append(skeleton('row', 4));
  const redraw = () => draw(main, tripId, state);
  // 닉네임: 지금 동행과, 지출에 낸 사람·나눈 사람으로 남은 나간 동행까지 (없는 사람만 한 번 더 읽는다)
  const asked = new Set();
  const loadProfiles = () => {
    const emails = [...(state.trip?.memberEmails ?? []), ...state.expenses.flatMap((e) => [e.paidBy, ...(e.sharedWith ?? [])])]
      .filter((m) => m && !asked.has(m));
    if (!emails.length) return;
    emails.forEach((m) => asked.add(m));
    getProfiles([...new Set(emails)]).then((p) => { Object.assign(state.profiles, p); redraw(); });
  };
  const unsubs = [
    watchTrip(tripId, (trip) => {
      if (!trip) return;
      state.trip = trip;
      loadProfiles();
      redraw();
      ensureRates(tripId, state);
    }),
    watchExpenses(tripId, (list) => { state.expenses = list; loadProfiles(); redraw(); ensureRates(tripId, state); },
      (err) => { console.error(err); toast('지출을 불러오지 못했어요', { kind: 'error' }); }),
  ];
  return () => unsubs.forEach((u) => u());
}

// 쓰인 외화 중 환율이 없는 통화가 있으면 한 번 받아 여행에 저장한다 (사용자가 나중에 고칠 수 있다)
async function ensureRates(tripId, state) {
  if (!state.trip || state.ratesFetched) return;
  const used = [...new Set(state.expenses.map((e) => e.currency).filter((c) => c && c !== 'KRW'))];
  const missing = used.filter((c) => !(state.trip.rates?.[c] > 0));
  if (!missing.length) return;
  state.ratesFetched = true;
  const fetched = await fetchKrwRates();
  if (!fetched) return;
  const rates = { ...(state.trip.rates ?? {}) };
  for (const c of missing) if (fetched[c]) rates[c] = fetched[c];
  await setTripRates(tripId, rates).catch((err) => console.warn('환율 저장 실패', err));
}

// 여행 기간의 날짜들 (Day 칩). 지출 탭은 Day 문서를 따로 읽지 않으므로 여행 시작·끝 날짜로 만든다
const tripDates = (trip) => (trip?.startDate && trip?.endDate ? dayList(trip.startDate, trip.endDate).map((d) => d.date) : []);

function nameOf(state, email) {
  return displayNameFor(state.profiles[email], email);
}

function draw(main, tripId, state) {
  clear(main);
  const trip = state.trip;
  if (!trip) return;
  const members = trip.memberEmails ?? [];
  const rates = trip.rates ?? {};
  const s = summarize(state.expenses, members, rates);
  const perHead = members.length ? s.totalKRW / members.length : s.totalKRW;

  const spendCount = state.expenses.filter((e) => !isTransfer(e)).length; // 보낸 돈 기록은 지출이 아니다
  main.append(tabHead({ title: '지출', count: `지출 ${spendCount}건`, addLabel: '지출 추가', onAdd: () => openDialog(tripId, state) }));
  // 폰: 요약 → 지출 목록 → 환율·정산 영수증 (자주 보는 목록이 긴 영수증 아래로 밀리지 않게).
  // 넓은 화면: 왼쪽에 목록, 오른쪽에 요약·환율·영수증 (css .expenses-layout)
  const listBox = el('div', { class: 'expense-list' });
  const side = el('div', { class: 'expense-side' });
  const layout = el('div', { class: 'expenses-layout' });
  main.append(layout);

  // 요약
  layout.append(el('section', { class: 'card expense-summary' },
    stat('총 지출', counted(`${tripId}:total`, s.totalKRW)),
    members.length > 1 ? stat('1인당', counted(`${tripId}:perHead`, perHead)) : null,
    ...Object.entries(s.byCurrency).filter(([c]) => c !== 'KRW').map(([c, v]) => stat(`${c} 합계`, formatAmount(v, c))),
    el('div', { class: 'stat' }, el('span', { class: 'muted', text: '분류별' }),
      el('div', { class: 'expense-chips' }, ...Object.entries(s.byCategory).sort((a, b) => b[1] - a[1])
        .map(([k, v]) => el('span', { class: 'tag', text: `${EXPENSE_CATEGORIES[k] ?? k} ${formatKRW(v)}` }))))),
    listBox, side);

  // 환율 (쓰인 외화만)
  const used = [...new Set(state.expenses.map((e) => e.currency).filter((c) => c && c !== 'KRW'))];
  if (used.length) {
    side.append(el('section', { class: 'card expense-rates' },
      el('span', { class: 'muted', text: '환율 (외화 1단위당 원화)' }),
      ...used.map((c) => {
        const input = el('input', { class: 'input', type: 'number', step: '0.0001', min: '0', value: rates[c] ?? '', placeholder: '직접 입력', 'aria-label': `${c} 환율` });
        input.addEventListener('change', async () => {
          const v = Number(input.value);
          if (!(v > 0)) return;
          await setTripRates(tripId, { ...rates, [c]: v }).catch((err) => { console.error(err); toast('환율을 저장하지 못했어요', { kind: 'error' }); });
        });
        return el('label', { class: 'expense-rate' }, `1 ${c} =`, input, '원');
      }),
      s.missingRates.length ? el('span', { class: 'muted', text: `${s.missingRates.join(', ')} 환율이 없어 원화 합계에서 빠졌어요` }) : null));
  }

  // 정산: 영수증 종이 모양 (위아래 뜯긴 자국, 점선 이음줄, 고정폭 금액)
  if (members.length > 1 || s.former.length) {
    const transfers = settle(s.perPerson);
    const who = (m) => `${nameOf(state, m)}${s.former.includes(m) ? ' (나간 동행)' : ''}`;
    const row = (label, value, cls = '') => el('div', { class: `receipt-row ${cls}` },
      el('span', { class: 'receipt-label', text: label }), el('span', { class: 'receipt-dots' }), el('span', { class: 'receipt-amount', text: value }));
    side.append(el('section', { class: 'card receipt' },
      el('div', { class: 'receipt-head' },
        el('div', { class: 'receipt-title', text: '정산 영수증' }),
        el('div', { class: 'muted', text: `${state.trip?.title ?? ''} · ${members.length}명` })),
      // 사람 줄을 누르면 그 사람이 낸 돈의 내역이 열리고, 이미 보낸 돈(총무에게 미리 보낸 돈 등)을 누구나 적고 고칠 수 있다
      el('div', { class: 'receipt-section' },
        ...s.participants.map((m) => el('button', {
          type: 'button', class: 'receipt-row receipt-person', dataset: { email: m },
          'aria-label': `${who(m)}, 낸 돈 ${formatKRW(s.perPerson[m].paid)}, 부담 ${formatKRW(s.perPerson[m].share)}. 눌러서 낸 돈 고치기`,
          onClick: () => openPaidDialog(tripId, state, m),
        }, el('span', { class: 'receipt-label', text: who(m) }), el('span', { class: 'receipt-dots' }),
        el('span', { class: 'receipt-amount', text: `낸 돈 ${formatKRW(s.perPerson[m].paid)} · 부담 ${formatKRW(s.perPerson[m].share)}` }))),
        el('p', { class: 'muted receipt-note receipt-hint', text: '이름을 누르면 이미 보낸 돈을 적을 수 있어요' })),
      el('div', { class: 'receipt-sep' }),
      el('div', { class: 'receipt-section' },
        ...(transfers.length
          ? transfers.map((t) => row(`${who(t.from)} → ${who(t.to)}`, formatKRW(t.amountKRW), 'receipt-transfer'))
          : [el('p', { class: 'muted receipt-note', text: state.expenses.length ? '정산할 금액이 없어요' : '지출을 적으면 누가 누구에게 얼마를 보내면 되는지 나와요' })])),
      el('div', { class: 'receipt-sep' }),
      el('div', { class: 'receipt-section' },
        row('총 지출', formatKRW(s.totalKRW), 'receipt-total'),
        row('1인당', formatKRW(perHead))),
      el('div', { class: 'receipt-foot', text: '즐거운 여행 되세요' })));
  }

  // 날짜별 목록 (최근 날짜부터)
  const byDate = new Map();
  for (const e of [...state.expenses].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))) {
    const key = e.date ?? '';
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(e);
  }
  if (!state.expenses.length) {
    listBox.append(el('p', { class: 'muted expense-empty', text: '식비, 교통비, 입장료를 적어 두면 여행 경비 합계와 동행 정산이 자동으로 계산돼요.' }));
    return;
  }
  const rows = [];
  for (const [date, list] of byDate) {
    const spend = list.filter((e) => !isTransfer(e));
    const dayTotal = spend.reduce((sum, e) => sum + (toKRW(e.amount, e.currency, rates) ?? 0), 0);
    const els = list.map((e) => (isTransfer(e) ? transferRow(tripId, state, e, rates) : row(tripId, state, e, rates)));
    list.forEach((e, i) => rows.push({ el: els[i], key: e.id }));
    listBox.append(el('section', { class: 'expense-day' },
      el('div', { class: 'expense-day-head' }, el('strong', { text: date ? formatShort(date) : '날짜 없음' }), el('span', { class: 'muted', text: spend.length ? formatKRW(dayTotal) : '' })),
      ...els));
  }
  enter(state.scope, rows);
}

// 원화 합계는 이전 금액에서 새 금액으로 세어 올라간다 (토스식)
function counted(key, value) {
  const strong = el('strong');
  countUp(strong, key, [Math.round(value)], ([v]) => formatKRW(v));
  return strong;
}

function stat(label, value) {
  return el('div', { class: 'stat' }, el('span', { class: 'muted', text: label }), typeof value === 'string' ? el('strong', { text: value }) : value);
}

function row(tripId, state, e, rates) {
  const krw = toKRW(e.amount, e.currency, rates);
  return el('div', { class: 'expense-row' },
    el('button', { class: 'tl-body', onClick: () => openDialog(tripId, state, e) },
      el('div', { class: 'tl-meta' }, el('span', { class: 'tag', text: EXPENSE_CATEGORIES[e.category] ?? '기타' }),
        e.paidBy && el('span', { class: 'muted', text: `${nameOf(state, e.paidBy)} 결제` })),
      el('div', { class: 'tl-name', text: e.title || '(제목 없음)' }),
      e.note && el('div', { class: 'muted tl-memo' }, linkedText(e.note, { firstLineOnly: true }))),
    el('div', { class: 'expense-amount' },
      el('strong', { text: formatAmount(e.amount, e.currency) }),
      e.currency !== 'KRW' ? el('span', { class: 'muted', text: krw == null ? '환율 없음' : `≈ ${formatKRW(krw)}` }) : null));
}

// 보낸 돈 기록 한 줄: 누가 누구에게 얼마 (누르면 고친다)
function transferRow(tripId, state, e, rates) {
  const krw = toKRW(e.amount, e.currency, rates);
  const { from, to } = transferParties(e);
  return el('div', { class: 'expense-row expense-transfer' },
    el('button', { class: 'tl-body', onClick: () => openTransferDialog(tripId, state, { existing: e }) },
      el('div', { class: 'tl-meta' }, el('span', { class: 'tag', text: '보낸 돈' })),
      el('div', { class: 'tl-name', text: `${nameOf(state, from)} → ${to ? nameOf(state, to) : '?'}` }),
      e.note && el('div', { class: 'muted tl-memo' }, linkedText(e.note, { firstLineOnly: true }))),
    el('div', { class: 'expense-amount' },
      el('strong', { text: formatAmount(e.amount, e.currency) }),
      e.currency !== 'KRW' ? el('span', { class: 'muted', text: krw == null ? '환율 없음' : `≈ ${formatKRW(krw)}` }) : null));
}

// 정산에 나오는 사람들: 지금 동행 + 지출·보낸 돈에 남아 있는 나간 동행
function peopleOf(state) {
  return summarize(state.expenses, state.trip?.memberEmails ?? [], state.trip?.rates ?? {}).participants;
}

// "○○ 님이 낸 돈": 지출로 결제한 돈, 보낸 돈, 받은 돈을 나눠 보여 주고, 보낸 돈을 적거나 고친다 (동행 누구나)
function openPaidDialog(tripId, state, person) {
  const s = summarize(state.expenses, state.trip?.memberEmails ?? [], state.trip?.rates ?? {});
  const p = s.perPerson[person] ?? { paid: 0, share: 0 };
  const m = s.moved[person] ?? { sent: 0, received: 0 };
  const sent = state.expenses.filter((e) => isTransfer(e) && e.paidBy === person)
    .sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')));
  const dialog = el('dialog', { class: 'paid-dialog' });
  const line = (label, value, cls = '') => el('div', { class: `paid-line ${cls}` }, el('span', { class: 'muted', text: label }), el('strong', { text: value }));
  const open = (args) => { dialog.close(); openTransferDialog(tripId, state, args); };
  dialog.append(el('form', { method: 'dialog' },
    el('h2', { text: `${nameOf(state, person)} 님이 낸 돈` }),
    el('div', { class: 'dialog-body' },
      el('div', { class: 'paid-lines' },
        line('지출로 결제한 돈', formatKRW(p.paid - m.sent + m.received)),
        line('다른 동행에게 보낸 돈', formatKRW(m.sent)),
        m.received ? line('다른 동행에게 받은 돈', `− ${formatKRW(m.received)}`) : null,
        line('낸 돈', formatKRW(p.paid), 'paid-total'),
        line('부담할 돈', formatKRW(p.share))),
      sent.length ? el('div', { class: 'paid-records' },
        el('span', { class: 'muted paid-records-title', text: '보낸 돈 기록 (눌러서 고치기)' }),
        ...sent.map((e) => el('button', { type: 'button', class: 'paid-record', onClick: () => open({ existing: e }) },
          el('span', { text: `${e.date ? formatShort(e.date) : '날짜 없음'} · ${nameOf(state, transferParties(e).to)}에게` }),
          el('strong', { text: formatAmount(e.amount, e.currency) })))) : null,
      el('p', { class: 'muted ps-hint', text: '총무에게 미리 보낸 돈처럼 이미 주고받은 돈을 적으면 "낸 돈"에 더해지고, 남은 정산 금액이 그만큼 줄어요. 결제한 지출은 지출 목록에서 고쳐요.' })),
    el('div', { class: 'dialog-actions' },
      el('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, '닫기'),
      el('button', { type: 'button', class: 'btn btn-primary', onClick: () => open({ from: person }) }, '보낸 돈 적기'))));
  openModal(dialog);
}

// 보낸 돈 적기·고치기. 지출과 같은 모음에 category 'transfer' 로 저장한다 (lib/expenses.js): paidBy = 보낸 사람, sharedWith = [받은 사람]
function openTransferDialog(tripId, state, { existing = null, from = null } = {}) {
  const trip = state.trip;
  const s = summarize(state.expenses, trip.memberEmails ?? [], trip.rates ?? {});
  const people = peopleOf(state);
  const me = (auth.currentUser?.email ?? '').toLowerCase();
  const sender = existing?.paidBy ?? from ?? me;
  const receiver = existing ? transferParties(existing).to : defaultReceiver(s.perPerson, sender, people);
  const options = (selected) => people.map((m) => el('option', { value: m, selected: m === selected, text: nameOf(state, m) }));
  const fromSel = el('select', { class: 'input', id: 'tr-from' }, ...options(sender));
  const toSel = el('select', { class: 'input', id: 'tr-to' }, ...options(receiver));
  const amount = el('input', { class: 'input', id: 'tr-amount', type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: existing?.amount ?? '', required: true, placeholder: '금액' });
  const currency = el('select', { class: 'input', id: 'tr-currency' },
    ...CURRENCIES.map((c) => el('option', { value: c, selected: (existing?.currency ?? 'KRW') === c, text: c })));
  // 날짜는 여행 Day 칩으로 (date-field.js). 미리 보낸 돈은 여행 전이 많아 시작값은 오늘 그대로
  const date = createDateField({ id: 'tr-date', label: '보낸 날', dates: tripDates(trip), value: existing?.date ?? toDateStr(new Date()) });
  const note = el('input', { class: 'input', id: 'tr-note', value: existing?.note ?? '', placeholder: '예: 숙소비 선입금' });
  // 보내는 사람을 받는 사람과 같게 고르면 받는 사람을 다른 사람으로 옮긴다
  fromSel.addEventListener('change', () => {
    if (fromSel.value === toSel.value) toSel.value = defaultReceiver(s.perPerson, fromSel.value, people) ?? toSel.value;
  });
  const dialog = el('dialog', {});
  const form = el('form', { method: 'dialog' },
    el('h2', { text: existing ? '보낸 돈 고치기' : '보낸 돈 적기' }),
    el('div', { class: 'dialog-body' },
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { for: 'tr-from', text: '보낸 사람' }), fromSel),
        el('div', { class: 'field' }, el('label', { for: 'tr-to', text: '받은 사람' }), toSel)),
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { for: 'tr-amount', text: '금액' }), amount),
        el('div', { class: 'field' }, el('label', { for: 'tr-currency', text: '통화' }), currency)),
      date.field,
      el('div', { class: 'field' }, el('label', { for: 'tr-note', text: '메모 (선택)' }), note)),
    el('div', { class: 'dialog-actions' },
      existing ? el('button', {
        type: 'button', class: 'btn btn-danger',
        onClick: async () => {
          if (!(await confirmDialog('이 보낸 돈 기록을 삭제할까요?'))) return;
          try { await deleteExpense(tripId, existing.id); dialog.close(); toast('삭제했어요'); } catch (err) { console.error(err); toast('삭제하지 못했어요', { kind: 'error' }); }
        },
      }, '삭제') : null,
      el('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, '취소'),
      el('button', { type: 'submit', class: 'btn btn-primary' }, existing ? '저장' : '적기')));
  onSubmit(form, async (e) => { // 저장 중 연타 막기
    e.preventDefault();
    const data = {
      title: '보낸 돈', amount: Number(amount.value), currency: currency.value, category: TRANSFER,
      date: date.value || null, paidBy: fromSel.value, sharedWith: [toSel.value], note: note.value.trim(),
    };
    if (!(data.amount > 0)) { toast('금액을 입력해 주세요', { kind: 'error' }); amount.focus(); return; }
    if (!toSel.value || fromSel.value === toSel.value) { toast('보낸 사람과 받은 사람이 같아요', { kind: 'error' }); return; }
    try {
      if (existing) {
        const changes = changedFields(existing, data);
        if (hasChanges(changes)) await updateExpense(tripId, existing.id, changes);
      } else await addExpense(tripId, data);
      dialog.close();
      toast(existing ? '저장했어요' : `${nameOf(state, data.paidBy)} 님이 보낸 돈을 적었어요`);
    } catch (err) { console.error(err); toast('저장하지 못했어요', { kind: 'error' }); }
  });
  dialog.append(form); openModal(dialog); amount.focus();
}

function openDialog(tripId, state, existing = null) {
  const trip = state.trip;
  const members = trip.memberEmails ?? [];
  const me = (auth.currentUser?.email ?? '').toLowerCase();
  const title = el('input', { class: 'input', id: 'ex-title', value: existing?.title ?? '', required: true, placeholder: '예: 이치란 라멘' });
  const amount = el('input', { class: 'input', id: 'ex-amount', type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: existing?.amount ?? '', required: true, placeholder: '금액' });
  // 가장 최근에 적은 지출의 통화를 기본으로 (목록은 문서 아이디 순서라 첫 항목이 최근 것이 아니다)
  const latest = state.expenses.filter((e) => !isTransfer(e)).reduce((a, b) => (!a || (b.createdAt?.toMillis?.() ?? Infinity) >= (a.createdAt?.toMillis?.() ?? Infinity) ? b : a), null);
  const lastCurrency = latest?.currency ?? 'KRW';
  const currency = el('select', { class: 'input', id: 'ex-currency' },
    ...CURRENCIES.map((c) => el('option', { value: c, selected: (existing?.currency ?? lastCurrency) === c, text: c })));
  // 날짜는 여행 Day 칩으로 (date-field.js). 새 지출은 여행 중이면 오늘, 아니면 여행 첫날
  const dates = tripDates(trip);
  const date = createDateField({ id: 'ex-date', label: '날짜', dates, value: existing?.date ?? (tripDefaultDate(dates, toDateStr(new Date())) || toDateStr(new Date())) });
  // 이 지출에 낸 사람·나눈 사람으로 남은 나간 동행도 목록에 둔다 (편집하다가 조용히 빠지지 않게)
  const people = [...new Set([...members, ...(existing?.paidBy ? [existing.paidBy] : []), ...(existing?.sharedWith ?? [])])];
  const paidBy = el('select', { class: 'input', id: 'ex-paidby' },
    ...people.map((m) => el('option', { value: m, selected: (existing?.paidBy ?? me) === m, text: displayNameFor(state.profiles[m], m) })));
  const note = el('textarea', { class: 'input', id: 'ex-note', rows: '2', placeholder: '메모 (선택)' });
  note.value = existing?.note ?? '';
  let category = existing?.category ?? 'food';
  const chips = el('div', { class: 'chips' });
  const drawChips = () => chips.replaceChildren(...Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => el('button', {
    type: 'button', class: `chip${category === k ? ' active' : ''}`, 'aria-pressed': String(category === k), onClick: () => { category = k; drawChips(); },
  }, v)));
  drawChips();
  const shareBoxes = people.map((m) => {
    const box = el('input', { type: 'checkbox', value: m, checked: existing?.sharedWith?.length ? existing.sharedWith.includes(m) : members.includes(m) });
    return el('label', {}, box, displayNameFor(state.profiles[m], m));
  });

  const dialog = el('dialog', {});
  const form = el('form', { method: 'dialog' },
    el('h2', { text: existing ? '지출 편집' : '지출 추가' }),
    el('div', { class: 'dialog-body' },
      el('div', { class: 'field' }, el('label', { for: 'ex-title', text: '내용' }), title),
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { for: 'ex-amount', text: '금액' }), amount),
        el('div', { class: 'field' }, el('label', { for: 'ex-currency', text: '통화' }), currency)),
      el('div', { class: 'field' }, el('label', { text: '분류' }), chips),
      date.field, // Day 칩 줄은 한 줄을 다 쓴다
      people.length > 1 ? el('div', { class: 'field' }, el('label', { for: 'ex-paidby', text: '낸 사람' }), paidBy) : null,
      people.length > 1 ? el('div', { class: 'field' }, el('label', { text: '나누는 사람' }), el('div', { class: 'share-list' }, ...shareBoxes)) : null,
      el('div', { class: 'field' }, el('label', { for: 'ex-note', text: '메모' }), note)),
    el('div', { class: 'dialog-actions' },
      existing ? el('button', {
        type: 'button', class: 'btn btn-danger',
        onClick: async () => {
          if (!(await confirmDialog(`'${existing.title}' 지출을 삭제할까요?`))) return;
          try { await deleteExpense(tripId, existing.id); dialog.close(); } catch (err) { console.error(err); toast('삭제하지 못했어요', { kind: 'error' }); }
        },
      }, '삭제') : null,
      el('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, '취소'),
      el('button', { type: 'submit', class: 'btn btn-primary' }, existing ? '저장' : '추가')));
  onSubmit(form, async (e) => { // 저장 중 연타 막기
    e.preventDefault();
    const sharedWith = shareBoxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => b.value);
    const data = {
      title: title.value.trim(), amount: Number(amount.value), currency: currency.value, category,
      date: date.value || null, paidBy: people.length > 1 ? paidBy.value : (members[0] ?? me),
      sharedWith, note: note.value, // 항상 명시해 둔다 (비워 두면 '그때 동행 전원'이 아니라 '지금 동행 전원'이 되어 나중에 합류한 사람까지 나눠 낸다)
    };
    if (!data.title) { toast('내용을 입력해 주세요', { kind: 'error' }); title.focus(); return; }
    if (!(data.amount > 0)) { toast('금액을 입력해 주세요', { kind: 'error' }); amount.focus(); return; }
    if (people.length > 1 && !sharedWith.length) { toast('나누는 사람을 한 명 이상 골라 주세요', { kind: 'error' }); return; }
    try {
      if (existing) {
        // 바꾼 필드만 저장한다 (그 사이 동행이 고친 다른 필드를 옛 값으로 덮어쓰지 않게)
        const changes = changedFields(existing, data);
        if (hasChanges(changes)) await updateExpense(tripId, existing.id, changes);
      } else await addExpense(tripId, data);
      dialog.close();
    } catch (err) { console.error(err); toast('저장하지 못했어요', { kind: 'error' }); }
  });
  dialog.append(form); openModal(dialog); title.focus();
}
