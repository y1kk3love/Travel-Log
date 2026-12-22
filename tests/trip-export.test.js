import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripExport, exportFileName } from '../js/lib/trip-export.js';

const stamp = { toDate: () => new Date('2026-12-01T00:00:00Z'), seconds: 1, nanoseconds: 0 };

test('tripExport: 여행의 글 자료를 모두 담고, 대표 사진 바이트는 빼고, 서버 시각은 읽을 수 있게 바꾼다', () => {
  const out = tripExport({
    trip: { id: 't1', title: '제주', startDate: '2026-12-28', endDate: '2026-12-30', cover: { toUint8Array() {} }, createdAt: stamp, memberEmails: ['a@example.com'], rates: { JPY: 9 } },
    days: [{ id: 'd1', date: '2026-12-28', order: 0 }],
    places: [{ id: 'p1', name: '협재', dayId: 'd1', photoCount: 2, routeToNext: { key: 'x' } }],
    checklist: [{ id: 'c1', text: '여권' }], reservations: [{ id: 'r1', files: [{ id: 'f1', name: '표.pdf' }] }], expenses: [{ id: 'e1', amount: 3000, createdAt: stamp }],
  }, new Date('2026-12-22T03:00:00Z'));
  assert.equal(out.format, 'travel-log-trip');
  assert.equal(out.version, 1);
  assert.equal(out.exportedAt, '2026-12-22T03:00:00.000Z');
  assert.equal('cover' in out.trip, false);
  assert.equal(out.trip.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(out.expenses[0].createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal('routeToNext' in out.places[0], false); // 예전 앱이 남긴 쓰지 않는 값
  assert.deepEqual([out.days.length, out.places[0].name, out.checklist[0].text, out.reservations[0].files[0].name], [1, '협재', '여권', '표.pdf']);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out); // 파일로 써도 그대로
});

test('exportFileName: 파일 이름에 쓸 수 없는 글자를 뺀다', () => {
  assert.equal(exportFileName({ title: '오사카 / 교토: "봄"', startDate: '2027-02-13' }), '여행로그_오사카 교토 봄_2027-02-13.json');
  assert.equal(exportFileName({ title: '', startDate: '2027-02-13' }), '여행로그_여행_2027-02-13.json');
});
