import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedIds, chooseLink, withoutPlaces, linkFields, siblingPlaceIds, sharedLocation, sameLocation } from '../js/lib/reservation-links.js';

test('siblingPlaceIds: 같은 예약에 연결된 다른 장소들 (숙소 여러 박의 체크인·숙박·체크아웃)', () => {
  const reservations = [
    { id: 'R1', linkedPlaceIds: ['a', 'b', 'c'] },
    { id: 'R2', linkedPlaceIds: ['d'], linkedPlaceId: 'd' },
    { id: 'R3', linkedPlaceId: 'e' }, // 예전 문서: 한 개 연결만
  ];
  assert.deepEqual(siblingPlaceIds(reservations, 'b'), ['a', 'c']);
  assert.deepEqual(siblingPlaceIds(reservations, 'd'), []); // 혼자 연결된 장소
  assert.deepEqual(siblingPlaceIds(reservations, 'e'), []);
  assert.deepEqual(siblingPlaceIds(reservations, 'x'), []); // 예약과 상관없는 장소
  assert.deepEqual(siblingPlaceIds([...reservations, { id: 'R4', linkedPlaceIds: ['c', 'f'] }], 'c'), ['a', 'b', 'f']); // 두 예약에 걸치면 둘 다
});

test('sharedLocation: 연결된 장소 중 위치가 있는 첫 곳의 위치 (없으면 null)', () => {
  const places = [
    { id: 'a', lat: null, lng: null, address: null },
    { id: 'b', lat: 33.24, lng: 126.56, address: '서귀포시 중앙로', placeId: 'G1' },
    { id: 'c', lat: 1, lng: 2, address: '다른 곳' },
  ];
  assert.deepEqual(sharedLocation(places, ['a', 'b', 'c']), { lat: 33.24, lng: 126.56, address: '서귀포시 중앙로', placeId: 'G1' });
  assert.deepEqual(sharedLocation(places, ['c']), { lat: 1, lng: 2, address: '다른 곳', placeId: null });
  assert.equal(sharedLocation(places, ['a']), null);
  assert.equal(sharedLocation(places, ['gone']), null);
});

test('sameLocation: 위도·경도·주소·구글 장소 ID 가 모두 같아야 같은 위치', () => {
  const a = { lat: 33.24, lng: 126.56, address: '서귀포시', placeId: 'G1' };
  assert.equal(sameLocation(a, { ...a }), true);
  assert.equal(sameLocation(a, { ...a, lat: 33.25 }), false);
  assert.equal(sameLocation(a, { ...a, address: '제주시' }), false);
  assert.equal(sameLocation({ lat: 1, lng: 2 }, { lat: 1, lng: 2, address: null, placeId: null }), true); // 없는 것과 null 은 같다
  assert.equal(sameLocation(null, { lat: null, lng: null }), true);
  assert.equal(sameLocation(null, a), false);
});

test('linkedIds: 여러 개 연결(linkedPlaceIds)과 예전 한 개 연결(linkedPlaceId)을 합쳐 중복 없이', () => {
  assert.deepEqual(linkedIds({ linkedPlaceIds: ['a', 'b'], linkedPlaceId: 'a' }), ['a', 'b']);
  assert.deepEqual(linkedIds({ linkedPlaceId: 'x' }), ['x']);
  assert.deepEqual(linkedIds({ linkedPlaceIds: [], linkedPlaceId: null }), []);
  assert.deepEqual(linkedIds(null), []);
});

test('chooseLink: "연결 안 함"을 고르면 여러 박 연결까지 전부 끊는다', () => {
  assert.deepEqual(chooseLink(['in', 'night', 'out'], ''), []);
});

test('chooseLink: 첫 연결을 그대로 두면 숙소 여러 박 연결을 지킨다', () => {
  assert.deepEqual(chooseLink(['in', 'night', 'out'], 'in'), ['in', 'night', 'out']);
});

test('chooseLink: 다른 장소를 고르면 그 하나로 바뀐다 (예전 연결이 남지 않는다)', () => {
  assert.deepEqual(chooseLink(['in', 'night', 'out'], 'other'), ['other']);
  assert.deepEqual(chooseLink([], 'p1'), ['p1']);
});

test('withoutPlaces: 지운 장소를 연결에서 뺀다 (예전 한 개 연결 필드도 함께 본다)', () => {
  assert.deepEqual(withoutPlaces({ linkedPlaceIds: ['a', 'b', 'c'] }, ['b']), ['a', 'c']);
  assert.deepEqual(withoutPlaces({ linkedPlaceId: 'a', linkedPlaceIds: [] }, ['a']), []);
});

test('linkFields: 저장할 두 필드 (한 개 연결 필드는 첫 연결로 맞춘다)', () => {
  assert.deepEqual(linkFields(['a', 'b']), { linkedPlaceIds: ['a', 'b'], linkedPlaceId: 'a' });
  assert.deepEqual(linkFields([]), { linkedPlaceIds: [], linkedPlaceId: null });
});
