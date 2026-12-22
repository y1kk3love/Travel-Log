import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardArea } from '../js/lib/keyboard.js';

test('keyboardArea: 키보드가 올라오면 그 위 보이는 자리(높이·위치)를 알려 준다', () => {
  assert.deepEqual(keyboardArea({ height: 330.4, offsetTop: 120.2, scale: 1 }, 664), { height: 330, top: 120 });
});

test('keyboardArea: 키보드가 없으면 null — 주소창이 접히거나, 아이폰 iOS 26 이 키보드를 내린 뒤 24px 를 남겨도', () => {
  assert.equal(keyboardArea({ height: 664, offsetTop: 0, scale: 1 }, 664), null);
  assert.equal(keyboardArea({ height: 745, offsetTop: 0, scale: 1 }, 664), null);
  assert.equal(keyboardArea({ height: 640, offsetTop: 24, scale: 1 }, 664), null);
  assert.equal(keyboardArea({ height: 664, offsetTop: 24, scale: 1 }, 664), null);
});

test('keyboardArea: 화면을 두 손가락으로 확대한 것은 키보드가 아니다. 확대한 채 키보드가 올라와도 원래 크기로 잰다', () => {
  assert.equal(keyboardArea({ height: 332, offsetTop: 200, scale: 2 }, 664), null);
  assert.deepEqual(keyboardArea({ height: 165, offsetTop: 400, scale: 2 }, 664), { height: 330, top: 334 }); // 화면 밖으로 밀리지 않게
});
