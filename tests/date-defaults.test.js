import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tripDefaultDate, reservationStart, checkoutFor, arrivalFor,
  splitDateTime, joinDateTime, shiftDateTime, dayChipLabel, newPlaceEstimate,
} from '../js/lib/date-defaults.js';

const DATES = ['2027-02-13', '2027-02-14', '2027-02-15', '2027-02-16'];

test('tripDefaultDate: 여행 중이면 오늘, 아니면 여행 첫날', () => {
  assert.equal(tripDefaultDate(DATES, '2027-02-15'), '2027-02-15');
  assert.equal(tripDefaultDate(DATES, '2026-12-01'), '2027-02-13');
  assert.equal(tripDefaultDate(DATES, '2027-03-01'), '2027-02-13');
  assert.equal(tripDefaultDate([], '2027-02-15'), '');
});

test('reservationStart: 종류마다 시각, 기타는 비움', () => {
  assert.equal(reservationStart('stay', DATES, '2026-12-01'), '2027-02-13T15:00');
  assert.equal(reservationStart('flight', DATES, '2026-12-01'), '2027-02-13T09:00');
  assert.equal(reservationStart('food', DATES, '2027-02-14'), '2027-02-14T12:00');
  assert.equal(reservationStart('etc', DATES, '2026-12-01'), '');
  assert.equal(reservationStart('stay', [], '2026-12-01'), '');
});

test('checkoutFor: 체크인 다음 날 11:00, 다음 날이 여행 밖이면 비움', () => {
  assert.equal(checkoutFor('2027-02-14T15:00', DATES), '2027-02-15T11:00');
  assert.equal(checkoutFor('2027-02-16T15:00', DATES), '', '마지막 날 체크인');
  assert.equal(checkoutFor('', DATES), '');
  assert.equal(checkoutFor('2027-02-14', DATES), '', '시각 없는 값은 일시가 아니다');
});

test('arrivalFor: 출발과 같은 일시', () => {
  assert.equal(arrivalFor('2027-02-13T09:00'), '2027-02-13T09:00');
  assert.equal(arrivalFor(''), '');
  assert.equal(arrivalFor(null), '');
});

test('splitDateTime·joinDateTime: 둘 다 있어야 값, 하나만 있으면 빠진 쪽을 알려 준다', () => {
  assert.deepEqual(splitDateTime('2027-02-14T15:30'), { date: '2027-02-14', time: '15:30' });
  assert.deepEqual(splitDateTime(''), { date: '', time: '' });
  assert.deepEqual(splitDateTime(null), { date: '', time: '' });
  assert.deepEqual(joinDateTime('2027-02-14', '15:30'), { value: '2027-02-14T15:30', missing: null });
  assert.deepEqual(joinDateTime('2027-02-14', ''), { value: '', missing: 'time' });
  assert.deepEqual(joinDateTime('', '15:30'), { value: '', missing: 'date' });
  assert.deepEqual(joinDateTime('', ''), { value: '', missing: null });
});

test('shiftDateTime: 분을 더하고 자정을 넘으면 날짜도 넘어간다', () => {
  assert.equal(shiftDateTime('2027-02-14T15:00', 30), '2027-02-14T15:30');
  assert.equal(shiftDateTime('2027-02-14T23:30', 60), '2027-02-15T00:30');
  assert.equal(shiftDateTime('2027-02-28T23:50', 30), '2027-03-01T00:20');
  assert.equal(shiftDateTime('', 30), '');
});

test('dayChipLabel: "Day 2 · 2/14 (일)"', () => {
  assert.equal(dayChipLabel(1, '2027-02-14'), 'Day 2 · 2/14 (일)');
  assert.equal(dayChipLabel(0, '2027-12-05'), 'Day 1 · 12/5 (일)');
});

test('newPlaceEstimate: 그 날 끝에 새 장소를 붙이면 앞 장소 시각 + 머무는 시간', () => {
  const day = [
    { id: 'a', category: 'sight', time: '10:00', stayMinutes: 60, lat: 35, lng: 135 },
    { id: 'm', category: 'note', time: null },
    { id: 'b', category: 'food', time: null, stayMinutes: 30, lat: 35, lng: 135 }, // 같은 자리: 걷는 시간 0 → 11:00
  ];
  assert.equal(newPlaceEstimate(day), '11:30');
  assert.equal(newPlaceEstimate([{ id: 'x', category: 'sight', time: null }]), null, '앞에 시각이 없으면 추정하지 않는다');
  assert.equal(newPlaceEstimate([]), null);
});
