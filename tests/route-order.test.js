import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearestOrder, routeKm, orderUpdates, sortPlan } from '../js/lib/route-order.js';

// 위도 35 한 줄 위에 경도 135 + n·0.01 로 늘어놓아 거리를 손으로 셀 수 있게 (0.01도 ≈ 0.911km)
const at = (id, n, extra = {}) => ({ id, category: 'sight', lat: 35, lng: 135 + n * 0.01, ...extra });
const note = (id) => ({ id, category: 'note', lat: null, lng: null });
const noLoc = (id) => ({ id, category: 'sight', lat: null, lng: null });
const ids = (list) => list.map((p) => p.id);

test('nearestOrder: 첫 장소에서 가까운 곳부터', () => {
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('D', 3), at('B', 1), at('C', 2)])), ['A', 'B', 'C', 'D']);
});

test('nearestOrder: 마지막이 숙소면 제자리 (숙소가 아니면 함께 정렬)', () => {
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('B', 3), at('C', 1), at('H', 0.5, { category: 'stay' })])), ['A', 'C', 'B', 'H']);
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('B', 3), at('C', 1), at('H', 0.5)])), ['A', 'H', 'C', 'B']);
});

test('nearestOrder: 메모는 앞 장소에 붙는다 (첫 장소 앞 메모는 맨 앞)', () => {
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('B', 3), note('m1'), at('C', 1)])), ['A', 'C', 'B', 'm1']);
  assert.deepEqual(ids(nearestOrder([note('m0'), at('A', 0), at('C', 2), at('B', 1)])), ['m0', 'A', 'B', 'C']);
});

test('nearestOrder: 위치 없는 장소는 뒤로, 원래 순서대로 (마지막 숙소 앞)', () => {
  const list = [at('A', 0), noLoc('X'), at('C', 2), noLoc('Y'), at('B', 1), at('H', 5, { category: 'stay' })];
  assert.deepEqual(ids(nearestOrder(list)), ['A', 'B', 'C', 'X', 'Y', 'H']);
});

test('nearestOrder: 첫 장소에 위치가 없으면 위치 있는 첫 곳에서 출발', () => {
  // X 는 제자리, 출발점은 원래 순서상 위치 있는 첫 곳 D(3) → 거기서 가까운 C(2), B(1)
  assert.deepEqual(ids(nearestOrder([noLoc('X'), at('D', 3), at('B', 1), at('C', 2)])), ['X', 'D', 'C', 'B']);
});

test('nearestOrder: 거리가 같으면 원래 순서 (같은 자리에 둘)', () => {
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('P', 1), at('Q', 1)])), ['A', 'P', 'Q']);
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('Q', 1), at('P', 1)])), ['A', 'Q', 'P']);
});

test('nearestOrder: 같은 객체를 돌려주고, 장소가 둘 이하이거나 비어도 그대로', () => {
  const a = at('A', 0), b = at('B', 1);
  const out = nearestOrder([a, b]);
  assert.equal(out[0], a);
  assert.deepEqual(ids(out), ['A', 'B']);
  assert.deepEqual(nearestOrder([]), []);
});

test('routeKm: 메모·위치 없는 곳은 건너뛰고 합한다', () => {
  // A(0) → C(2) → B(1): 2 + 1 = 3 칸 ≈ 3 × 0.911 = 2.73km
  const km = routeKm([at('A', 0), note('m'), noLoc('X'), at('C', 2), at('B', 1)]);
  assert.ok(Math.abs(km - 2.73) < 0.01, `${km}`);
  assert.equal(routeKm([at('A', 0)]), 0);
});

test('orderUpdates: 자리가 바뀐 것만', () => {
  assert.deepEqual(orderUpdates([{ id: 'a', order: 0 }, { id: 'b', order: 5 }, { id: 'c', order: 1.5 }]), [{ id: 'b', order: 1 }, { id: 'c', order: 2 }]);
  assert.deepEqual(orderUpdates([{ id: 'a', order: 0 }, { id: 'b', order: 1 }, { id: 'c', order: 2 }]), []);
});

test('nearestOrder: 숙소 뒤에 장소를 더해도 그 날 마지막 숙소는 맨 끝으로 (체크아웃은 빼고)', () => {
  // 호텔 체크인을 먼저 넣고 관광지를 뒤에 더한 흔한 경우: 호텔 H 가 가장 가깝지만 끝에 둔다
  const hotel = at('H', 0.5, { category: 'stay', name: '교토 호텔 체크인' });
  assert.deepEqual(ids(nearestOrder([at('A', 0), at('B', 5), at('C', 6), hotel, at('K', 20)])), ['A', 'B', 'C', 'K', 'H']);
  // 체크아웃은 아침에 떠나는 곳이라 끝에 두지 않고 거리대로
  const out = at('O', 1, { category: 'stay', name: '교토 호텔 체크아웃' });
  assert.deepEqual(ids(nearestOrder([at('B', 0), out, at('C', 3), at('D', 2)])), ['B', 'O', 'D', 'C']);
});

test('nearestOrder: 마지막 숙소 뒤의 메모는 숙소에 붙어 끝에 그대로', () => {
  const list = [at('A', 0), at('B', 3), at('C', 1), at('H', 0.5, { category: 'stay' }), note('m')];
  assert.deepEqual(ids(nearestOrder(list)), ['A', 'C', 'B', 'H', 'm']);
});

test('sortPlan: 순서가 그대로면 order 값이 띄엄띄엄이어도 아무것도 쓰지 않는다', () => {
  // 예약에서 만든 장소(orderForTime)·지운 자리 때문에 order 가 -1, 0.5 처럼 되어 있어도 '이미 가까운 순'
  const day = [at('A', 0, { order: -1 }), at('B', 1, { order: 0 }), at('C', 2, { order: 0.5 }), at('D', 3, { order: 2 })];
  const plan = sortPlan(day);
  assert.deepEqual(ids(plan.sorted), ['A', 'B', 'C', 'D']);
  assert.deepEqual(plan.updates, []);
  // 바뀌면 새 자리대로 order 를 매긴다
  const moved = sortPlan([at('A', 0, { order: 0 }), at('C', 2, { order: 1 }), at('B', 1, { order: 2 })]);
  assert.deepEqual(moved.updates, [{ id: 'B', order: 1 }, { id: 'C', order: 2 }]);
});
