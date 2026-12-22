import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSamePlaces, samePlaceWhere } from '../js/lib/duplicates.js';

const places = [
  { id: 'a', name: '우무', placeId: 'G1', dayId: null, lat: 33.51, lng: 126.52 },
  { id: 'b', name: '한라산 호텔 체크인', category: 'stay', placeId: 'G2', dayId: 'd1', lat: 33.25, lng: 126.56 },
  { id: 'c', name: '한라산 호텔 체크아웃', category: 'stay', placeId: 'G2', dayId: 'd3', lat: 33.25, lng: 126.56 },
  { id: 'd', name: '돈사돈', placeId: null, dayId: 'd2', lat: 33.4789, lng: 126.4649 },
  { id: 'n', name: '우무', category: 'note', dayId: 'd1', lat: null, lng: null },
];
const days = [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }];

test('findSamePlaces: 구글 장소 ID 가 같으면 이름이 달라도 같은 곳', () => {
  assert.deepEqual(findSamePlaces(places, { name: '우무 동문시장점', placeId: 'G1', lat: 33.51, lng: 126.52 }).map((p) => p.id), ['a']);
  assert.deepEqual(findSamePlaces(places, { name: '호텔', placeId: 'G2' }).map((p) => p.id), ['b', 'c']);
});

test('findSamePlaces: ID 가 없으면 이름이 같고 50m 안일 때만 (지점이 다른 같은 가게는 다른 곳)', () => {
  assert.deepEqual(findSamePlaces(places, { name: ' 돈사돈 ', placeId: 'G9', lat: 33.47895, lng: 126.46492 }).map((p) => p.id), ['d']);
  assert.deepEqual(findSamePlaces(places, { name: '돈사돈', placeId: 'G9', lat: 33.25, lng: 126.41 }), []);
  assert.deepEqual(findSamePlaces(places, { name: '우무', placeId: null, lat: null, lng: null }), []); // 위치를 모르면 묻지 않는다, 메모도 아니다
});

test('samePlaceWhere: 어디에 있는지 말로 (보관함·Day)', () => {
  assert.equal(samePlaceWhere([places[0]], days), '보관함');
  assert.equal(samePlaceWhere([places[1], places[2]], days), 'Day 1·Day 3');
  assert.equal(samePlaceWhere([{ dayId: 'gone' }, places[3]], days), '보관함·Day 2'); // 지워진 Day 는 보관함에 보인다
});
