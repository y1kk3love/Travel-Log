import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasCoords, distanceKm, walkMinutes, driveMinutes, travelBetween, legLabel, groupOverlapping, splitLegs, locateErrorMessage } from '../js/lib/geo.js';

test('locateErrorMessage: 권한이 꺼져 있으면 앱은 폰 설정, 웹은 브라우저 설정으로 안내', () => {
  const denied = { code: 1 };
  assert.match(locateErrorMessage(denied, { native: true }), /폰 설정 → 앱 → 여행 로그 → 권한 → 위치/);
  assert.ok(!locateErrorMessage(denied, { native: true }).includes('브라우저'));
  assert.match(locateErrorMessage(denied, { native: false }), /브라우저 설정/);
  assert.equal(locateErrorMessage(new Error('unsupported'), { native: false }), '이 브라우저는 위치를 지원하지 않아요');
  assert.equal(locateErrorMessage({ code: 3 }, { native: true }), '위치를 가져오지 못했어요');
  assert.equal(locateErrorMessage(undefined), '위치를 가져오지 못했어요');
});

test('hasCoords', () => {
  assert.equal(hasCoords({ lat: 35, lng: 135 }), true);
  assert.equal(hasCoords({ lat: null, lng: null }), false);
  assert.equal(hasCoords({}), false);
  assert.equal(hasCoords(null), false);
});

test('distanceKm: 같은 점은 0, 후시미이나리→기요미즈데라는 약 3.3km', () => {
  assert.equal(distanceKm({ lat: 35, lng: 135 }, { lat: 35, lng: 135 }), 0);
  const d = distanceKm({ lat: 34.9671, lng: 135.7727 }, { lat: 34.9949, lng: 135.7850 });
  assert.ok(d > 3.2 && d < 3.4, `got ${d}`);
});

test('walkMinutes: 4.5km/h 기준 올림, 최소 1분', () => {
  assert.equal(walkMinutes(1.1), 15);
  assert.equal(walkMinutes(0), 1);
});

test('driveMinutes: 짧은 길은 시속 40km + 타고 내리는 10분, 30km 를 넘는 몫은 시속 80km', () => {
  assert.equal(driveMinutes(10), 25);
  assert.equal(driveMinutes(30), 55);
  assert.equal(driveMinutes(110), 115);
});

test('travelBetween: 3km 까지는 걷고 넘으면 차로. 같은 자리(10m 안)나 위치를 모르면 0분', () => {
  const a = { lat: 35, lng: 135 };
  assert.deepEqual(travelBetween(a, { lat: 35.009, lng: 135 }), { mode: 'walk', minutes: 14 });
  assert.deepEqual(travelBetween(a, { lat: 35.05, lng: 135 }), { mode: 'car', minutes: 19 });
  assert.deepEqual(travelBetween(a, { lat: 35.00005, lng: 135 }), { mode: null, minutes: 0 });
  assert.deepEqual(travelBetween(a, { lat: null, lng: null }), { mode: null, minutes: 0 });
  assert.deepEqual(travelBetween(null, a), { mode: null, minutes: 0 });
  // 김포 → 제주처럼 비행기로 갈 거리는 차로 몇 시간이라고 하지 않는다 (서울 → 부산은 차로)
  assert.deepEqual(travelBetween({ lat: 37.5587, lng: 126.7945 }, { lat: 33.5104, lng: 126.4914 }), { mode: null, minutes: 0 });
  assert.equal(travelBetween({ lat: 37.5547, lng: 126.9707 }, { lat: 35.1151, lng: 129.0414 }).mode, 'car');
});

test('legLabel: 3km 이하는 도보, 넘으면 차로 걸리는 어림 시간, 좌표 없으면 null', () => {
  assert.equal(legLabel({ lat: 35, lng: 135 }, { lat: 35.009, lng: 135 }), '도보 14분 · 1.0km');
  assert.equal(legLabel({ lat: 35, lng: 135 }, { lat: 35.05, lng: 135 }), '차로 약 19분 · 5.6km');
  assert.equal(legLabel({ lat: 35, lng: 135 }, { lat: 35.5, lng: 135 }), '차로 약 1시간 15분 · 55.6km');
  assert.equal(legLabel({ lat: 37.5587, lng: 126.7945 }, { lat: 33.5104, lng: 126.4914 }), '거리 451.0km');
  assert.equal(legLabel({ lat: 35, lng: 135 }, { lat: null, lng: null }), null);
  assert.equal(legLabel({ name: '이름만' }, { lat: 35, lng: 135 }), null);
});

test('splitLegs: 좌표 있는 장소만 순서대로 이어 구간 목록을 만든다', () => {
  const places = [
    { id: 'a', lat: 1, lng: 1 }, { id: 'b', lat: null, lng: null }, { id: 'c', lat: 2, lng: 2 }, { id: 'd', lat: 3, lng: 3 },
  ];
  assert.deepEqual(splitLegs(places).map((l) => [l.from.id, l.to.id]), [['a', 'c'], ['c', 'd']]);
  assert.deepEqual(splitLegs([{ id: 'x', lat: 1, lng: 1 }]), []);
});

test('groupOverlapping: 같은 자리(약 10m 안)의 장소는 한 묶음, 좌표 없는 장소는 제외', () => {
  const hotel1 = { id: 'a', lat: 35.71282, lng: 139.78204, label: '3' };
  const hotel2 = { id: 'b', lat: 35.71283, lng: 139.78205, label: '6' }; // 1~2m 차이
  const other = { id: 'c', lat: 35.7148, lng: 139.7967, label: '4' };
  const none = { id: 'd', lat: null, lng: null, label: '5' };
  const groups = groupOverlapping([hotel1, other, hotel2, none]);
  assert.deepEqual(groups.map((g) => g.items.map((p) => p.id)), [['a', 'b'], ['c']]);
  assert.equal(groups[0].lat, 35.71282);
});
