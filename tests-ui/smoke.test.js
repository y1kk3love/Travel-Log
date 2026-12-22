// 화면 테스트 (npm run test:ui): 실제 화면 코드를 가짜 데이터(harness/)로 띄워 주요 흐름이 깨지지 않았는지 본다.
// 로그인·Firebase·구글 지도 없이 돈다 — 이 컴퓨터 밖으로 나가는 요청은 모두 막는다 (지도 로드 한도도 쓰지 않는다).
// 브라우저는 내려받지 않고 설치된 크롬(없으면 엣지)을 쓴다. CI(ubuntu) 에는 크롬이 들어 있다.
// PW_BROWSER=webkit 이면 아이폰 사파리와 같은 엔진으로 같은 테스트를 돈다 (처음 한 번 npx playwright-core install webkit).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

const IS_WEBKIT = process.env.PW_BROWSER === 'webkit';

let server, browser, base;
const outside = (url) => url.protocol !== 'blob:' && url.hostname !== '127.0.0.1'; // 기기 안 사진(blob:)은 밖이 아니다 (WebKit 은 이것도 물어본다)
const problems = []; // 화면에서 난 오류 (테스트마다 비운다)

before(async () => {
  server = http.createServer((req, res) => {
    let file = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (file.endsWith('/')) file += 'index.html';
    const full = path.join(ROOT, file);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream' }).end(fs.readFileSync(full));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/harness/`;
  if (IS_WEBKIT) { browser = await webkit.launch(); return; }
  const channels = process.env.PW_CHANNEL ? [process.env.PW_CHANNEL] : ['chrome', 'msedge'];
  let lastError;
  for (const channel of channels) {
    try { browser = await chromium.launch({ channel }); break; } catch (err) { lastError = err; }
  }
  if (!browser) throw lastError;
});
after(async () => { await browser?.close(); await new Promise((r) => server.close(r)); });

// 폰 크기 화면을 연다. 밖으로 나가는 요청(글꼴·지도·날씨)은 막는다
// touch: 손가락으로 쓰는 폰으로 (pointer: coarse)
// now: 오늘을 고정한다 (여행 중인지에 따라 달라지는 시작값을 확인할 때)
async function open(hash, { width = 390, height = 844, now = null, userAgent = undefined, touch = false } = {}) {
  problems.length = 0;
  const page = await browser.newPage({ viewport: { width, height }, userAgent, ...(touch ? { isMobile: true, hasTouch: true } : {}) });
  page.setDefaultTimeout(process.env.CI ? 30000 : 10000); // 없는 것을 기다리다 실패할 때 오래 걸리지 않게
  await page.route(outside, (route) => route.abort());
  page.on('pageerror', (err) => problems.push(String(err)));
  // 윈도우용 WebKit 은 화면 전환(View Transitions)에서 브라우저가 통째로 죽는다. 전환만 끄고 본다
  if (IS_WEBKIT) await page.addInitScript(() => { Document.prototype.startViewTransition = undefined; });
  if (now) await page.clock.setFixedTime(new Date(now));
  await page.goto(base + hash);
  return page;
}
const noProblems = () => assert.deepEqual(problems, [], '화면에서 오류가 났다');
const texts = (page, selector) => page.locator(selector).allTextContents();

test('홈: 여행 목록이 뜨고, 대표 사진 없는 카드의 안내가 태그와 겹치지 않는다', async () => {
  const page = await open('#/');
  await page.locator('.trip-feature').first().waitFor();
  assert.ok((await texts(page, '.trip-title')).includes('대환장친구들'));
  const hint = await page.locator('.trip-feature .cover-hint').first().boundingBox();
  const meta = await page.locator('.trip-feature .trip-meta').first().boundingBox();
  assert.ok(hint.y + hint.height <= meta.y, '안내 글이 D-day·동행 태그 위에서 끝나야 한다');
  noProblems();
  await page.close();
});

test('일정: 있는 장소를 열면 읽기 화면이 먼저, "편집"을 눌러야 입력 폼. 바꾼 시간이 저장된다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.tl-item[data-id="P2"] .tl-open').click();
  const sheet = page.locator('.sheet');
  await sheet.waitFor();
  assert.equal(await sheet.getAttribute('role'), 'dialog');
  assert.equal(await sheet.getAttribute('aria-modal'), 'true');
  assert.equal(await page.locator('#app').evaluate((n) => n.inert), true, '창이 열린 동안 뒤 화면은 잠근다');
  assert.equal((await sheet.locator('h2').textContent()), '오사카성');
  assert.ok(await sheet.locator('.place-view-memo').isVisible(), '메모가 첫 화면에 보인다');
  assert.equal(await sheet.locator('#ps-name').isVisible(), false, '입력 폼은 아직 안 보인다');
  await page.locator('.photo-chip').nth(1).waitFor(); // 썸네일 두 장
  await sheet.getByRole('button', { name: '편집' }).click();
  assert.equal(await sheet.locator('h2').textContent(), '장소 편집');
  await sheet.locator('#ps-time').fill('14:30');
  await sheet.getByRole('button', { name: '저장' }).click();
  await page.locator('.sheet-overlay').waitFor({ state: 'detached' });
  assert.match(await page.locator('.tl-item[data-id="P2"] .tl-meta').textContent(), /14:30/);
  assert.equal(await page.locator('#app').evaluate((n) => n.inert), false);
  noProblems();
  await page.close();
});

test('일정: 썸네일을 누르면 원본을 받아 크게 보여 준다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.tl-item[data-id="P2"] .tl-open').click();
  await page.locator('.photo-chip .photo-open').first().click();
  const img = page.locator('.lightbox img');
  await img.waitFor();
  await page.waitForFunction(() => document.querySelector('.lightbox img')?.naturalWidth > 0);
  assert.equal(await img.evaluate((n) => n.naturalWidth), 1280, '원본(1280px)이 열린다');
  noProblems();
  await page.close();
});

test('보관함: 분류로 걸러 보고 지역별로 묶인다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.pool-item').first().waitFor();
  assert.deepEqual(await texts(page, '.pool-region'), ['교토부 4', '나라현 1', '효고현 1', '기타 1']);
  await page.locator('.pool-filter .chip', { hasText: '식사' }).click();
  assert.deepEqual(await texts(page, '.pool-item .tl-name'), ['니시키 시장', '스테이크랜드 고베관', '친구가 알려 준 라멘집']);
  await page.locator('.pool-filter .chip', { hasText: '전체' }).click();
  assert.equal(await page.locator('.pool-item').count(), 7);
  noProblems();
  await page.close();
});

test('일정: 순서를 끌어 옮기면 항목이 손가락을 따라오고 놓은 자리로 간다', async () => {
  const page = await open('#/trip/T1', { width: 390, height: 1400 }); // 일정이 한 화면에 다 들어오게 (가장자리 자동 스크롤 없이)
  const handle = page.locator('.tl-item[data-id="P1"] .drag-handle');
  await handle.waitFor();
  await page.waitForTimeout(700); // 처음 떠오르는 움직임이 끝난 뒤
  const box = await handle.boundingBox();
  const target = await page.locator('.tl-item[data-id="P4"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 80, { steps: 4 });
  assert.match(await page.locator('.tl-item[data-id="P1"]').evaluate((n) => n.style.transform), /translateY\(/, '끄는 항목이 따라온다');
  await page.mouse.move(box.x + box.width / 2, target.y + 4, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.timeline .tl-item .tl-name')?.textContent === '오사카성');
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), ['오사카성', '저녁은 도톤보리에서 자유롭게', '간사이 국제공항 (KIX)', '호텔 체크인']);
  noProblems();
  await page.close();
});

test('일정: 끌다가 화면 아래 가장자리에 가면 스스로 스크롤한다', async () => {
  const page = await open('#/trip/T1', { width: 390, height: 640 });
  const handle = page.locator('.tl-item[data-id="P1"] .drag-handle');
  await handle.waitFor();
  await page.waitForTimeout(700);
  await handle.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, 630, { steps: 5 }); // 화면 맨 아래 근처에서 멈춘다
  await page.waitForFunction((y) => window.scrollY > y + 40, before);
  await page.mouse.move(box.x + box.width / 2, 300, { steps: 3 }); // 가운데로 돌아오면 멈춘다
  const stopped = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.scrollY), stopped);
  await page.mouse.up();
  noProblems();
  await page.close();
});

test('긴 여행: Day 를 골라도 Day 탭의 가로 스크롤이 처음으로 돌아가지 않고, 고른 탭이 화면 안에 있다', async () => {
  const page = await open('#/trip/T6');
  await page.locator('.day-tab').nth(9).waitFor();
  await page.locator('.day-tab').nth(7).scrollIntoViewIfNeeded();
  await page.locator('.day-tab').nth(7).click();
  await page.locator('.day-title', { hasText: 'Day 8' }).waitFor();
  assert.ok(await page.locator('.day-tabs').evaluate((n) => n.scrollLeft) > 0, '스크롤 자리를 지킨다');
  await page.locator('.day-tab').nth(9).click();
  const tab = await page.locator('.day-tab.active').boundingBox();
  assert.ok(tab.x >= 0 && tab.x + tab.width <= 390, '고른 Day 가 화면 안에 보인다');
  assert.equal(await page.locator('.day-tabs').evaluate((n) => getComputedStyle(n).position), 'sticky');
  noProblems();
  await page.close();
});

test('예약·지출·체크리스트: 폰에서 첫 내용이 화면 위쪽에서 시작한다', async () => {
  const page = await open('#/trip/T1/reservations');
  await page.locator('.reservation').first().waitFor();
  assert.ok((await page.locator('.reservation').first().boundingBox()).y < 300, '첫 예약 카드');
  await page.goto(`${base}#/trip/T1/expenses`);
  await page.locator('.expense-row').first().waitFor();
  const row = await page.locator('.expense-row').first().boundingBox();
  const receipt = await page.locator('.receipt').boundingBox();
  assert.ok(row.y < 600, '첫 지출이 첫 화면 안에 있다');
  assert.ok(row.y < receipt.y, '지출 목록이 정산 영수증보다 위');
  await page.goto(`${base}#/trip/T1/checklist`);
  await page.locator('.check-group').first().waitFor();
  assert.ok((await page.locator('.check-group').first().boundingBox()).y < 300, '첫 체크리스트 그룹');
  noProblems();
  await page.close();
});

test('체크리스트: "각자" 항목은 내 체크만 바뀌고 몇 명이 했는지 보인다', async () => {
  const page = await open('#/trip/T1/checklist');
  const row = page.locator('.check-row', { hasText: '여권 유효기간 확인' });
  await row.waitFor();
  assert.equal(await row.locator('.check-personal').textContent(), '각자 2/7');
  assert.equal(await row.locator('input[type=checkbox]').isChecked(), false, '남이 체크해도 내 것은 그대로');
  await row.locator('input[type=checkbox]').check();
  await page.locator('.check-row', { hasText: '여권 유효기간 확인' }).locator('.check-personal', { hasText: '각자 3/7' }).waitFor();
  assert.equal(await page.locator('.check-row', { hasText: '여권 유효기간 확인' }).locator('input[type=checkbox]').isChecked(), true);
  noProblems();
  await page.close();
});

test('넓은 화면: 지출은 두 단이고 정산 영수증은 종이 폭을 넘지 않는다', async () => {
  const page = await open('#/trip/T1/expenses', { width: 1280, height: 800 });
  await page.locator('.receipt').waitFor();
  const receipt = await page.locator('.receipt').boundingBox();
  const list = await page.locator('.expense-list').boundingBox();
  assert.ok(receipt.width <= 440, `영수증 폭 ${receipt.width}`);
  assert.ok(list.x + list.width <= receipt.x, '목록은 왼쪽, 영수증은 오른쪽');
  noProblems();
  await page.close();
});

test('시작 실패: 모듈 하나가 옛 파일이라 앱이 시작하지 못하면 한 번 스스로 다시 열어 정상으로 돌아온다', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(outside, (route) => route.abort());
  // 배포 직후처럼: 첫 번째로 받는 router.js 는 app.js 가 찾는 이름이 없는 "옛 파일"
  let served = 0;
  await page.route('**/js/router.js', (route) => {
    served += 1;
    if (served === 1) route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: 'export const old = true;' });
    else route.continue();
  });
  await page.goto(`${base}#/`);
  await page.locator('.trip-feature').first().waitFor(); // 스스로 다시 연 뒤 홈이 뜬다
  assert.ok(served >= 2, '다시 받아 왔다');
  assert.equal(await page.evaluate(() => window.__tlBooted), true);
  await page.close();
});

test('시작 실패: 다시 열어도 안 되면 계속 돌지 않고 "다시 열기" 안내를 보여 준다', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(outside, (route) => route.abort());
  let served = 0;
  await page.route('**/js/router.js', (route) => { served += 1; route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: 'export const old = true;' }); });
  await page.goto(`${base}#/`);
  await page.getByRole('button', { name: '다시 열기' }).waitFor();
  await page.waitForTimeout(1800);
  assert.equal(served, 2, '한 번만 스스로 다시 열었다');
  await page.close();
});

test('지출: 정산 영수증에서 이름을 눌러 이미 보낸 돈을 적으면 그 사람의 "낸 돈"에 더해지고, 고치고 지울 수 있다', async () => {
  const page = await open('#/trip/T1/expenses');
  const person = page.locator('.receipt-person[data-email="friend1@example.com"]');
  await person.waitFor();
  assert.match(await person.textContent(), /낸 돈 0원/);
  assert.equal(await page.locator('.tab-count').textContent(), '지출 2건');
  await person.click();
  await page.getByRole('heading', { name: '민지 님이 낸 돈' }).waitFor();
  await page.getByRole('button', { name: '보낸 돈 적기' }).click();
  await page.locator('#tr-amount').fill('9000');
  assert.equal(await page.locator('#tr-from').inputValue(), 'friend1@example.com');
  assert.notEqual(await page.locator('#tr-to').inputValue(), 'friend1@example.com', '받은 사람은 다른 사람');
  await page.getByRole('button', { name: '적기', exact: true }).click();
  await page.locator('.receipt-person[data-email="friend1@example.com"]', { hasText: '낸 돈 9,000원' }).waitFor();
  assert.equal(await page.locator('.tab-count').textContent(), '지출 2건', '보낸 돈 기록은 지출 건수에 들어가지 않는다');
  assert.equal(await page.locator('.expense-transfer').count(), 1);
  // 고치기: 목록의 기록을 눌러 금액을 바꾼다
  await page.locator('.expense-transfer .tl-body').click();
  await page.locator('#tr-amount').fill('5000');
  await page.getByRole('button', { name: '저장' }).click();
  await page.locator('.receipt-person[data-email="friend1@example.com"]', { hasText: '낸 돈 5,000원' }).waitFor();
  // 지우기
  await page.locator('.expense-transfer .tl-body').click();
  await page.locator('dialog[open] .btn-danger').click();
  await page.locator('dialog[open]').last().getByRole('button', { name: '삭제' }).click(); // 확인 창
  await page.locator('.receipt-person[data-email="friend1@example.com"]', { hasText: '낸 돈 0원' }).waitFor();
  noProblems();
  await page.close();
});

// 페이지 안의 가짜 데이터(harness/fake-db.js)를 읽는다. 화면 밖에서 저장된 값을 확인할 때
const placesNow = (page) => page.evaluate(async () => {
  const db = await import('/js/db.js');
  return new Promise((resolve) => { const stop = db.watchPlaces('T1', (list) => { resolve(list); setTimeout(() => stop?.(), 0); }); });
});

test('장소 보기: 편집을 누르지 않고 보기 화면에서 바로 삭제한다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.tl-item[data-id="P2"] .tl-open').click();
  const sheet = page.locator('.sheet');
  await sheet.getByRole('button', { name: '삭제' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: '삭제' }).click(); // 확인 창
  await page.locator('.sheet-overlay').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.tl-item[data-id="P2"]').count(), 0);
  noProblems();
  await page.close();
});

test('일정 → 보관함: 장소를 끌어 "가고 싶은 곳"에 놓으면 날짜가 빠져 보관함으로 간다', async () => {
  const page = await open('#/trip/T1', { width: 390, height: 1400 });
  const handle = page.locator('.tl-item[data-id="P2"] .drag-handle');
  await handle.waitFor();
  await page.waitForTimeout(700);
  const box = await handle.boundingBox();
  const pool = await page.locator('.pool-head').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, pool.y + pool.height / 2, { steps: 8 });
  assert.ok(await page.locator('.pool.drop-target').count(), '보관함 위에 오면 놓을 자리로 표시한다');
  await page.mouse.up();
  await page.locator('.pool-item[data-id="P2"]').waitFor();
  assert.equal(await page.locator('.timeline .tl-item[data-id="P2"]').count(), 0);
  noProblems();
  await page.close();
});

test('일정 → 보관함: Day 메뉴에서 여러 개를 골라 한 번에 보낸다 (메모도)', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.day-more').click();
  await page.getByRole('button', { name: '골라서 보관함으로 보내기' }).click();
  await page.locator('.tl-item[data-id="P2"] .tl-select').check();
  await page.locator('.tl-item[data-id="P3"] .tl-select').check();
  assert.match(await page.locator('.select-bar').textContent(), /2개 고름/);
  await page.locator('.select-bar').getByRole('button', { name: '보관함으로' }).click();
  await page.locator('.pool-item[data-id="P3"]').waitFor(); // 메모도 보관함에 보인다
  await page.locator('.pool-item[data-id="P2"]').waitFor();
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), ['간사이 국제공항 (KIX)', '호텔 체크인']);
  assert.equal(await page.locator('.select-bar').count(), 0, '보내고 나면 고르기 모드가 끝난다');
  noProblems();
  await page.close();
});

test('숙소 예약: 위치를 넣으면 날마다 생기는 일정에 같은 위치가 들어가고, 한 곳을 고치면 같은 예약의 다른 날도 바뀐다', async () => {
  const page = await open('#/trip/T1/reservations');
  await page.getByRole('button', { name: '예약 추가' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-type').selectOption('stay'); // 일시 시각은 숙소 시작값 15:00
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-14"]').click();
  await dialog.locator('#rs-checkout .day-chip[data-date="2027-02-16"]').click();
  await dialog.locator('#rs-title').fill('난바 호텔');
  await dialog.locator('#ps-search').fill('34.6687, 135.5013'); // "위도, 경도" 는 검색 없이 바로 위치가 된다
  await dialog.locator('.ps-location', { hasText: '위치 설정됨' }).waitFor();
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  let stays = (await placesNow(page)).filter((p) => p.name.startsWith('난바 호텔'));
  assert.equal(stays.length, 3, '체크인·숙박·체크아웃');
  assert.ok(stays.every((p) => p.lat === 34.6687 && p.lng === 135.5013), '세 곳 모두 같은 위치');
  // 장소 창에서 한 곳(숙박)의 위치를 고치면 나머지 두 곳도 따라간다
  const night = stays.find((p) => p.name.endsWith('숙박'));
  await page.goto(page.url().replace(/#.*$/, `#/trip/T1/planner/${night.id}`));
  await page.locator(`.tl-item[data-id="${night.id}"] .tl-open`).click();
  const sheet = page.locator('.sheet');
  await sheet.getByRole('button', { name: '편집' }).click();
  await sheet.locator('#ps-search').fill('34.6655, 135.5010');
  await sheet.locator('.ps-location', { hasText: '34.6655' }).waitFor();
  await sheet.getByRole('button', { name: '저장' }).click();
  await page.locator('.sheet-overlay').waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
  stays = (await placesNow(page)).filter((p) => p.name.startsWith('난바 호텔'));
  assert.ok(stays.every((p) => p.lat === 34.6655 && p.lng === 135.501), '같은 예약의 세 곳이 함께 바뀐다');
  noProblems();
  await page.close();
});

test('창이 열린 동안 뒤 페이지는 스크롤되지 않고, 닫으면 다시 스크롤된다 (iOS 에서 창 전체가 끌려 다니던 것)', async () => {
  const page = await open('#/trip/T1', { width: 390, height: 640 });
  await page.locator('.tl-item[data-id="P2"]').waitFor();
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  await page.locator('.sheet-overlay.open').waitFor();
  await page.waitForTimeout(600);
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(195, 80); // 창 바깥(어두운 곳)에서 굴려도
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.scrollY), before, '뒤 페이지가 움직이면 안 된다');
  await page.keyboard.press('Escape');
  await page.locator('.sheet-overlay').waitFor({ state: 'detached' });
  await page.mouse.wheel(0, 400);
  await page.waitForFunction((y) => window.scrollY > y, before);
  noProblems();
  await page.close();
});

test('키보드가 올라와 보이는 영역이 줄면, 장소 창은 그 영역 안(키보드 위)에 머문다 (iOS 에서 창 전체가 밀려 올라가던 것)', async () => {
  problems.length = 0;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(outside, (route) => route.abort());
  page.on('pageerror', (err) => problems.push(String(err)));
  // iOS 는 키보드가 올라와도 화면(레이아웃) 크기는 그대로고, 보이는 영역(visualViewport)만 줄고 위로 밀린다. 그걸 흉내 낸다
  await page.addInitScript(() => {
    const vv = new EventTarget();
    Object.assign(vv, { width: 390, height: 844, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    window.__keyboard = (height, offsetTop) => { vv.height = height; vv.offsetTop = offsetTop; vv.dispatchEvent(new Event('resize')); };
  });
  await page.goto(base + '#/trip/T1');
  await page.locator('.tl-item[data-id="P2"]').waitFor();
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  await page.locator('.sheet-overlay.open').waitFor();
  await page.evaluate(() => window.__keyboard(480, 150)); // 키보드 364px, 사파리가 보이는 영역을 150px 내린 상태
  await page.waitForTimeout(700);
  const r = await page.evaluate(() => {
    const o = document.querySelector('.sheet-overlay').getBoundingClientRect();
    const s = document.querySelector('.sheet').getBoundingClientRect();
    const f = document.activeElement.getBoundingClientRect();
    return { oTop: Math.round(o.top), oBottom: Math.round(o.bottom), sTop: Math.round(s.top), sBottom: Math.round(s.bottom), fBottom: Math.round(f.bottom), active: document.activeElement.id };
  });
  assert.equal(r.oTop, 150, '창 배경은 보이는 영역 위끝부터');
  assert.equal(r.oBottom, 630, '보이는 영역 아래끝(키보드 위)까지');
  assert.ok(r.sTop >= 150 && r.sBottom <= 630, `장소 창이 보이는 영역 안에 있다 ${JSON.stringify(r)}`);
  assert.ok(r.fBottom <= 630, `커서가 있는 칸(${r.active})이 키보드에 가리지 않는다`);
  await page.evaluate(() => window.__keyboard(844, 0)); // 키보드가 내려가면 원래대로
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => Math.round(document.querySelector('.sheet-overlay').getBoundingClientRect().bottom)), 844);
  noProblems();
  await page.close();
});

test('일정: Day 메뉴 "가까운 순으로 정렬" 뒤 "되돌리기"로 원래 순서', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.pool-item[data-id="P6"] .pool-move').selectOption('D1'); // 닌텐도 뮤지엄(우지)을 Day 1 맨 뒤로
  await page.locator('.timeline .tl-item[data-id="P6"]').waitFor();
  const before = ['간사이 국제공항 (KIX)', '오사카성', '저녁은 도톤보리에서 자유롭게', '호텔 체크인', '닌텐도 뮤지엄'];
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), before);
  await page.locator('.day-more').click();
  await page.getByRole('button', { name: '가까운 순으로 정렬' }).click();
  // 호텔(숙소)은 그 날 맨 끝에 고정. 나머지는 공항에서 가장 가까운 오사카성(메모가 붙어 감) → 오사카성에서 우지(≈35km)가 교토역(≈39km)보다 가깝다
  await page.waitForFunction(() => [...document.querySelectorAll('.timeline .tl-item .tl-name')].map((n) => n.textContent).at(-1) === '호텔 체크인');
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), ['간사이 국제공항 (KIX)', '오사카성', '저녁은 도톤보리에서 자유롭게', '닌텐도 뮤지엄', '호텔 체크인']);
  assert.match(await page.locator('#toast-root').textContent(), /가까운 순으로 정렬했어요 · 이동 [\d.]+km → [\d.]+km/);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.timeline .tl-item .tl-name')].map((n) => n.textContent).at(-1) === '닌텐도 뮤지엄');
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), before);
  noProblems();
  await page.close();
});

test('일정: 이미 가까운 순이면 "이미 가까운 순이에요"만 알리고 순서는 그대로', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.timeline .tl-item[data-id="P4"]').waitFor();
  const before = await texts(page, '.timeline .tl-item .tl-name');
  await page.locator('.day-more').click();
  await page.getByRole('button', { name: '가까운 순으로 정렬' }).click();
  await page.locator('#toast-root .toast', { hasText: '이미 가까운 순이에요' }).waitFor(); // 바깥 틀은 높이가 0 이라 알림 자체를 본다
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), before);
  noProblems();
  await page.close();
});

// ---- 날짜·시간 입력: 여행 Day 칩, 시작값, 빠른 시간 칩 (views/date-field.js) ----
const docsNow = (page, watcher) => page.evaluate(async (name) => {
  const db = await import('/js/db.js');
  return new Promise((resolve) => { const stop = db[name]('T1', (list) => { resolve(list); setTimeout(() => stop?.(), 0); }); });
}, watcher);
const activeDay = (dialog, id) => dialog.locator(`#${id} .day-chip.active`).getAttribute('data-date', { timeout: 1000 }).catch(() => null);

test('예약 추가: 숙소를 고르면 여행 첫날 15:00 · 다음 날 11:00 이 채워지고, Day 칩으로 바꾸면 체크아웃이 따라간다 (넣은 값은 그대로)', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2026-12-01T10:00:00' }); // 여행 전 → 첫날
  await page.getByRole('button', { name: '예약 추가' }).click();
  const dialog = page.locator('dialog[open]');
  assert.equal(await activeDay(dialog, 'rs-datetime'), null, '기타는 일시를 비워 둔다');
  await dialog.locator('#rs-type').selectOption('stay');
  assert.equal(await activeDay(dialog, 'rs-datetime'), '2027-02-13');
  assert.equal(await dialog.locator('#rs-datetime-time').inputValue(), '15:00');
  assert.equal(await activeDay(dialog, 'rs-checkout'), '2027-02-14');
  assert.equal(await dialog.locator('#rs-checkout-time').inputValue(), '11:00');
  // 체크인을 바꾸면 (아직 손대지 않은) 체크아웃이 다음 날로 따라간다. 다음 날이 여행 밖이면 비운다
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-16"]').click();
  assert.equal(await activeDay(dialog, 'rs-checkout'), null);
  assert.equal(await dialog.locator('#rs-checkout-time').inputValue(), '');
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-15"]').click();
  assert.equal(await activeDay(dialog, 'rs-checkout'), '2027-02-16');
  // 체크아웃을 직접 고치면 그 뒤로는 체크인을 바꿔도 건드리지 않는다
  await dialog.locator('#rs-checkout .quick-times').getByRole('button', { name: '12:00' }).click();
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-14"]').click();
  assert.equal(await activeDay(dialog, 'rs-checkout'), '2027-02-16');
  assert.equal(await dialog.locator('#rs-checkout-time').inputValue(), '12:00');
  await dialog.locator('#rs-title').fill('도톤보리 호텔');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  const saved = (await docsNow(page, 'watchReservations')).find((r) => r.title === '도톤보리 호텔');
  assert.equal(saved.datetime, '2027-02-14T15:00');
  assert.equal(saved.checkout, '2027-02-16T12:00');
  noProblems();
  await page.close();
});

test('예약 추가: 날짜만 고르고 시각을 비우면 저장하지 않고 시각을 넣으라고 알린다. +1시간은 자정을 넘으면 다음 날로', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2026-12-01T10:00:00' });
  await page.getByRole('button', { name: '예약 추가' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-14"]').click();
  await dialog.locator('#rs-title').fill('야간 투어');
  await dialog.getByRole('button', { name: '추가' }).click();
  await page.locator('#toast-root .toast', { hasText: '일시의 시각을 넣어 주세요' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'rs-datetime-time', '빠진 시각 칸으로 간다');
  await dialog.locator('#rs-datetime-time').fill('23:30');
  await dialog.locator('#rs-datetime .quick-times').getByRole('button', { name: '+1시간' }).click();
  assert.equal(await activeDay(dialog, 'rs-datetime'), '2027-02-15');
  assert.equal(await dialog.locator('#rs-datetime-time').inputValue(), '00:30');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  const saved = (await docsNow(page, 'watchReservations')).find((r) => r.title === '야간 투어');
  assert.equal(saved.datetime, '2027-02-15T00:30');
  noProblems();
  await page.close();
});

test('예약 편집: 있는 예약은 열기만 해서는 아무것도 채우거나 바꾸지 않는다', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2026-12-01T10:00:00' });
  const dates = async () => (await docsNow(page, 'watchReservations')).map((r) => ({ id: r.id, datetime: r.datetime ?? null, checkout: r.checkout ?? null, arrival: r.arrival ?? null }));
  const before = await dates();
  for (const id of ['R1', 'R2']) {
    await page.locator(`.reservation[data-id="${id}"]`).getByRole('button', { name: '편집' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByRole('button', { name: '저장' }).click();
    await dialog.waitFor({ state: 'detached' });
  }
  assert.deepEqual(await dates(), before);
  noProblems();
  await page.close();
});

test('지출: 날짜는 Day 칩으로 고르고, 여행 밖 날짜는 "다른 날"에 그대로 보인다', async () => {
  const page = await open('#/trip/T1/expenses', { now: '2026-12-01T10:00:00' });
  await page.getByRole('button', { name: '지출 추가' }).click();
  let dialog = page.locator('dialog[open]');
  assert.equal(await activeDay(dialog, 'ex-date'), '2027-02-13', '여행 전이면 여행 첫날');
  await dialog.locator('#ex-date .day-chip[data-date="2027-02-15"]').click();
  await dialog.locator('#ex-title').fill('후시미 기념품');
  await dialog.locator('#ex-amount').fill('1500');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchExpenses')).find((e) => e.title === '후시미 기념품').date, '2027-02-15');
  // 여행 전에 낸 돈: 열면 "다른 날 · 1/30" 이 고른 상태로 보이고, 그대로 저장해도 날짜가 바뀌지 않는다
  await page.evaluate(async () => { const db = await import('/js/db.js'); await db.updateExpense('T1', 'E2', { date: '2027-01-30' }); await new Promise((r) => setTimeout(r, 200)); }); // 목록이 새로 그려진 뒤에 누른다
  await page.locator('.expense-row .tl-body', { hasText: '공항 리무진' }).click();
  dialog = page.locator('dialog[open]');
  assert.equal(await activeDay(dialog, 'ex-date'), null);
  assert.equal((await dialog.locator('#ex-date .day-chip-other').textContent()).trim(), '다른 날 · 1/30');
  assert.equal(await dialog.locator('#ex-date-other').inputValue(), '2027-01-30');
  await dialog.getByRole('button', { name: '저장' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchExpenses')).find((e) => e.id === 'E2').date, '2027-01-30');
  noProblems();
  await page.close();
});

test('장소 창: 시간이 비어 있으면 앞 장소 기준 추정 시각 칩("~10:30")으로 한 번에 넣는다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.day-tab').nth(1).click(); // Day 2: 후시미 이나리 08:30 + 머무는 120분
  await page.locator('.tl-item[data-id="P5"]').waitFor();
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  const sheet = page.locator('.sheet');
  await sheet.locator('.quick-times').getByRole('button', { name: '~10:30' }).click();
  assert.equal(await sheet.locator('#ps-time').inputValue(), '10:30');
  await sheet.locator('.quick-times').getByRole('button', { name: '+30분' }).click();
  assert.equal(await sheet.locator('#ps-time').inputValue(), '11:00');
  noProblems();
  await page.close();
});

test('항공 예약: 도착은 출발 시각에서 시작하지만, 고치지 않으면 도착으로 저장하지 않는다', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2026-12-01T10:00:00' });
  await page.getByRole('button', { name: '예약 추가' }).click();
  let dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-type').selectOption('flight');
  assert.equal(await activeDay(dialog, 'rs-arrival'), '2027-02-13');
  assert.equal(await dialog.locator('#rs-arrival-time').inputValue(), '09:00');
  await dialog.locator('.rs-arrival-hint:not([hidden])').waitFor();
  await dialog.locator('#rs-title').fill('그대로 둔 항공');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchReservations')).find((r) => r.title === '그대로 둔 항공').arrival ?? null, null, '손대지 않은 도착은 비운다');
  // 고치면(+1시간 두 번) 그 값이 도착
  await page.getByRole('button', { name: '예약 추가' }).click();
  dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-type').selectOption('flight');
  await dialog.locator('#rs-arrival .quick-times').getByRole('button', { name: '+1시간' }).click();
  await dialog.locator('#rs-arrival .quick-times').getByRole('button', { name: '+1시간' }).click();
  assert.ok(await dialog.locator('.rs-arrival-hint').isHidden(), '고치면 안내가 사라진다');
  await dialog.locator('#rs-title').fill('고친 항공');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchReservations')).find((r) => r.title === '고친 항공').arrival, '2027-02-13T11:00');
  noProblems();
  await page.close();
});

test('Day 칩: 미리 채운(고른) 칩은 가로 스크롤 안에 보인다 (오늘이 여행 셋째 날, 체크아웃은 넷째 날)', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2027-02-15T10:00:00' });
  await page.getByRole('button', { name: '예약 추가' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-type').selectOption('stay');
  for (const id of ['rs-datetime', 'rs-checkout']) {
    await page.waitForFunction((fid) => {
      const row = document.querySelector(`#${fid} .day-chips`), on = row?.querySelector('.chip.active');
      if (!on) return false;
      const r = row.getBoundingClientRect(), c = on.getBoundingClientRect();
      return c.left >= r.left - 1 && c.right <= r.right + 1;
    }, id, { timeout: 2000 });
  }
  noProblems();
  await page.close();
});

test('Day 칩·빠른 칩: 키보드로 누른 뒤에도 포커스가 그 칩에 남는다', async () => {
  const page = await open('#/trip/T1/reservations', { now: '2026-12-01T10:00:00' });
  await page.getByRole('button', { name: '예약 추가' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#rs-datetime .day-chip[data-date="2027-02-14"]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.date), '2027-02-14');
  await dialog.locator('#rs-datetime .quick-times').getByRole('button', { name: '12:00' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab'); // 12:00 다음 칩으로
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '15:00');
  noProblems();
  await page.close();
});

test('지출: "다른 날" 칸을 비우면 날짜도 비워 저장한다 (칸은 비었는데 옛 날짜가 저장되지 않게)', async () => {
  const page = await open('#/trip/T1/expenses', { now: '2026-12-01T10:00:00' });
  await page.locator('.expense-row .tl-body', { hasText: '공항 리무진' }).waitFor();
  await page.evaluate(async () => { const db = await import('/js/db.js'); await db.updateExpense('T1', 'E2', { date: '2027-01-30' }); await new Promise((r) => setTimeout(r, 200)); }); // 목록이 새로 그려진 뒤에 누른다
  await page.locator('.expense-row .tl-body', { hasText: '공항 리무진' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#ex-date-other').fill('');
  await dialog.locator('#ex-date-other').dispatchEvent('change');
  assert.equal((await dialog.locator('#ex-date .day-chip-other').textContent()).trim(), '다른 날');
  await dialog.getByRole('button', { name: '저장' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchExpenses')).find((e) => e.id === 'E2').date ?? null, null);
  noProblems();
  await page.close();
});

test('지출: 여행 안 날짜도 "지우기"로 비워 날짜 없이 저장할 수 있다', async () => {
  const page = await open('#/trip/T1/expenses', { now: '2026-12-01T10:00:00' });
  await page.getByRole('button', { name: '지출 추가' }).click();
  const dialog = page.locator('dialog[open]');
  assert.equal(await activeDay(dialog, 'ex-date'), '2027-02-13');
  await dialog.getByRole('button', { name: '지우기' }).click();
  assert.equal(await activeDay(dialog, 'ex-date'), null);
  assert.ok(await dialog.getByRole('button', { name: '지우기' }).isHidden(), '비우면 지우기는 숨는다');
  await dialog.locator('#ex-title').fill('날짜 모르는 지출');
  await dialog.locator('#ex-amount').fill('2000');
  await dialog.getByRole('button', { name: '추가' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await docsNow(page, 'watchExpenses')).find((e) => e.title === '날짜 모르는 지출').date ?? null, null);
  noProblems();
  await page.close();
});

test('장소 창: 날짜(Day)를 바꾸면 추정 시각 칩도 그 날 기준으로 바뀐다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.tl-item[data-id="P4"]').waitFor(); // Day 1 끝: 호텔 체크인 18:00
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  const sheet = page.locator('.sheet');
  await sheet.locator('.quick-times').getByRole('button', { name: '~18:00' }).waitFor();
  await sheet.locator('#ps-day').selectOption('D2'); // 후시미 이나리 08:30 + 120분
  await sheet.locator('.quick-times').getByRole('button', { name: '~10:30' }).waitFor({ timeout: 2000 });
  await sheet.locator('#ps-day').selectOption(''); // 보관함: 추정할 앞 장소가 없다
  await page.waitForFunction(() => !document.querySelector('.sheet .quick-times')?.textContent.includes('~'), null, { timeout: 2000 });
  noProblems();
  await page.close();
});

test('탑승권: 가운데 비행기가 아래 비행 시간 글자를 가리지 않는다 (폰·넓은 화면)', async () => {
  for (const width of [390, 1280]) {
    const page = await open('#/trip/T1/reservations', { width, now: '2026-12-02T10:00:00' });
    await page.locator('.ticket .ticket-line').first().waitFor();
    // 비행기는 점선의 ::after 라 상자를 직접 못 잰다: 점선 가운데 + 옮긴 만큼(transform) + 글자 높이로 아래 끝을 셈한다
    const gap = await page.evaluate(() => {
      const line = document.querySelector('.ticket .ticket-line');
      const label = line.nextElementSibling;
      const plane = getComputedStyle(line, '::after');
      const l = line.getBoundingClientRect();
      const ty = new DOMMatrix(plane.transform).m42;
      const planeBottom = l.top + l.height / 2 + ty + parseFloat(plane.height);
      return label.getBoundingClientRect().top - planeBottom;
    });
    assert.ok(gap >= 0, `폭 ${width}: 비행기가 비행 시간 글자를 ${(-gap).toFixed(1)}px 가린다`);
    noProblems();
    await page.close();
  }
});

// ---- 길찾기: 국내는 네이버 지도, 해외는 Google 지도 (lib/directions.js) ----
const PHONE = {
  android: 'Mozilla/5.0 (Linux; Android 15; SM-S928N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
};
const linkOf = (locator) => locator.evaluate((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target') }));

test('길찾기: 국내 여행은 PC 에서 네이버 지도 웹, 안드로이드에서 네이버 지도 앱으로. 해외는 Google 지도 그대로', async () => {
  const pc = await open('#/trip/T9', { width: 1280, height: 800 });
  const legs = pc.locator('.tl-leg');
  await legs.first().waitFor();
  assert.match(await legs.nth(0).textContent(), /차로 약 \d+분 · 26\.\dkm/);
  assert.match(await legs.nth(1).textContent(), /도보 \d+분/);
  const far = await linkOf(legs.nth(0).locator('a'));
  assert.match(far.href, /^https:\/\/map\.naver\.com\/p\/directions\/[\d.]+,[\d.]+,.+\/-\/car$/);
  assert.equal(far.target, '_blank');
  assert.match((await linkOf(legs.nth(1).locator('a'))).href, /\/-\/walk$/);
  assert.match(await pc.locator('.tl-item[data-id="JP2"] .tl-est').textContent(), /도착 ~11:5\d/); // 10:00 + 60분 + 차 (걸어서면 오후 4시가 넘는다)
  noProblems();
  await pc.close();

  const phone = await open('#/trip/T9', { userAgent: PHONE.android });
  await phone.locator('.tl-item[data-id="JP2"] .tl-open').click();
  const here = await linkOf(phone.locator('.place-view-actions a').first());
  assert.match(here.href, /^intent:\/\/route\/car\?dlat=33\.394&dlng=126\.2396&dname=.+package=com\.nhn\.android\.nmap;end$/);
  assert.equal(here.target, null);
  noProblems();
  await phone.close();

  const osaka = await open('#/trip/T1', { userAgent: PHONE.android });
  const leg = osaka.locator('.tl-leg a').first();
  await leg.waitFor();
  assert.match((await linkOf(leg)).href, /^https:\/\/www\.google\.com\/maps\/dir\//);
  noProblems();
  await osaka.close();
});

test('길찾기: 아이폰에서 네이버 지도가 열리지 않으면 설치 안내를 띄운다', async () => {
  const page = await open('#/trip/T9', { userAgent: PHONE.iphone });
  const leg = page.locator('.tl-leg a').first();
  await leg.waitFor();
  assert.match((await linkOf(leg)).href, /^nmap:\/\/route\/car\?/);
  await leg.click();
  const toast = page.locator('#toast-root .toast', { hasText: '네이버 지도가 열리지 않았나요?' });
  await toast.waitFor();
  assert.equal(await toast.getByRole('button', { name: '설치하기' }).count(), 1);
  noProblems();
  await page.close();
});

test('보관함 → 일정: 여러 곳을 골라 한 번에 Day 에 넣고, 되돌릴 수 있다', async () => {
  const page = await open('#/trip/T1');
  await page.locator('.pool').getByRole('button', { name: '여러 곳 고르기' }).click();
  const bar = page.locator('.pool .select-bar');
  assert.equal(await bar.locator('select').isDisabled(), true, '고르기 전에는 넣을 수 없다');
  await page.locator('.pool-item[data-id="P7"] .pool-select').check();
  await page.locator('.pool .chip', { hasText: '카페' }).click(); // 분류를 바꿔도 고른 것은 남는다
  await page.locator('.pool-item[data-id="P11"] .tl-body').click(); // 줄을 눌러도 골라진다
  assert.match(await bar.textContent(), /2곳 고름/);
  await bar.locator('select').selectOption('D2');
  await page.locator('#toast-root .toast', { hasText: '2곳을 Day 2에 넣었어요' }).waitFor();
  assert.equal(await page.locator('.pool .select-bar').count(), 0, '넣고 나면 고르기가 끝난다');
  await page.locator('.day-tab').nth(1).click();
  await page.locator('.timeline .tl-item[data-id="P11"]').waitFor();
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), ['후시미 이나리 신사', '기요미즈데라', '이노다 커피 본점']);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await page.locator('.pool-item[data-id="P7"]').waitFor();
  assert.deepEqual(await texts(page, '.timeline .tl-item .tl-name'), ['후시미 이나리 신사']);
  noProblems();
  await page.close();
});

test('장소 추가: 이미 담은 곳이면 어디에 있는지 알려 주고, 그래도 추가할 수 있다', async () => {
  const page = await open('#/trip/T1');
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  const sheet = page.locator('.sheet');
  const notice = sheet.locator('.ps-same');
  assert.equal(await notice.isVisible(), false);
  await sheet.locator('#ps-search').fill('34.9949, 135.785');
  await sheet.locator('.ps-location', { hasText: '위치 설정됨' }).waitFor();
  assert.equal(await notice.isVisible(), false, '이름을 모르면 같은 곳이라고 하지 않는다');
  await sheet.locator('#ps-name').fill('기요미즈데라');
  await notice.waitFor();
  assert.match(await notice.textContent(), /이미 보관함에 있는 곳이에요/);
  await sheet.getByRole('button', { name: '추가', exact: true }).click();
  await page.locator('.timeline .tl-name', { hasText: '기요미즈데라' }).waitFor();
  // 있는 장소를 고칠 때는 자기 자신을 같은 곳이라고 하지 않는다
  await page.locator('.tl-item[data-id="P2"] .tl-open').click();
  await sheet.getByRole('button', { name: '편집' }).click();
  assert.equal(await sheet.locator('.ps-same').isVisible(), false);
  noProblems();
  await page.close();
});

test('폰: 지도를 접으면 일정이 위로 올라오고, 다시 열어도 접힌 채다. 넓은 화면에서는 접지 않는다', async () => {
  const page = await open('#/trip/T1', { width: 375, height: 812 });
  const first = page.locator('.timeline .tl-item').first();
  // 처음 열 때 항목이 떠오르는 움직임(약 0.4초)이 끝난 자리를 잰다
  const settledY = async () => { await first.waitFor(); await page.waitForTimeout(700); return (await first.boundingBox()).y; };
  const before = await settledY();
  await page.getByRole('button', { name: '지도 접기' }).click();
  const after = (await first.boundingBox()).y;
  assert.ok(before - after > 170, `접기 전 ${before} → 접은 뒤 ${after}`);
  assert.ok(after < 380, `첫 일정이 화면 위쪽 절반에서 시작한다 (${after})`);
  assert.equal(await page.locator('.map-box').isVisible(), false);
  await page.reload();
  const reopened = await settledY();
  const button = page.getByRole('button', { name: '지도 펼치기' });
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  assert.ok(Math.abs(reopened - after) < 2, `다시 연 뒤 ${reopened}, 접은 뒤 ${after}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.map-box').waitFor(); // 넓은 화면은 접어 두었어도 지도가 보인다
  assert.equal(await button.isVisible(), false);
  await page.setViewportSize({ width: 375, height: 812 });
  await button.click();
  await page.locator('.map-box').waitFor();
  noProblems();
  await page.close();
});

test('장소 편집: 있는 장소는 시간·메모·분류가 스크롤 없이 보이고 검색은 맨 아래, 새 장소는 검색부터', async () => {
  const page = await open('#/trip/T1', { width: 375, height: 812 });
  await page.locator('.tl-item[data-id="P2"] .tl-open').click();
  const sheet = page.locator('.sheet');
  await sheet.getByRole('button', { name: '편집' }).click();
  await page.waitForTimeout(600); // 시트가 올라오는 움직임
  const foot = (await sheet.locator('.sheet-foot').boundingBox()).y;
  for (const selector of ['#ps-name', '#ps-time', '#ps-memo', '.chips .chip >> nth=-1']) {
    const box = await sheet.locator(selector).last().boundingBox();
    assert.ok(box.y + box.height <= foot, `${selector} 가 버튼 줄 아래로 가려진다 (${Math.round(box.y + box.height)} > ${Math.round(foot)})`);
  }
  assert.ok((await sheet.locator('#ps-search').boundingBox()).y > (await sheet.locator('#ps-memo').boundingBox()).y);
  await sheet.getByRole('button', { name: '취소' }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '장소 추가' }).first().click();
  assert.ok((await sheet.locator('#ps-search').boundingBox()).y < (await sheet.locator('#ps-name').boundingBox()).y);
  noProblems();
  await page.close();
});

test('넓은 화면 홈: 다가오는 여행이 두 칸으로 놓여 한 화면에 들어온다', async () => {
  const page = await open('', { width: 1280, height: 800, now: '2026-12-22T10:00:00' });
  const cards = page.locator('.trip-feature');
  await cards.nth(1).waitFor();
  await page.waitForTimeout(600);
  const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
  assert.ok(Math.abs(a.y - b.y) < 2 && b.x > a.x + a.width, '두 카드가 나란하다');
  assert.ok(b.y + b.height <= 800, `카드 아래 ${b.y + b.height}`);
  noProblems();
  await page.close();
});

test('여행 내보내기: 여행 메뉴에서 일정·체크리스트·예약·지출이 담긴 파일을 받는다', async () => {
  const page = await open('#/trip/T1');
  await page.getByRole('button', { name: '여행 메뉴' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '파일로 내보내기' }).click()]);
  assert.equal(download.suggestedFilename(), '여행로그_대환장친구들_2027-02-13.json');
  const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(data.format, 'travel-log-trip');
  assert.equal(data.trip.title, '대환장친구들');
  assert.ok(data.places.some((p) => p.name === '오사카성') && data.expenses.length && data.reservations.length && data.checklist.length && data.days.length === 4);
  noProblems();
  await page.close();
});

// ---- 아이폰 ----
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

test('폰: 글을 넣거나 고르는 칸의 글자는 모두 16px 이상 (아이폰 사파리는 더 작은 칸을 누르면 화면을 확대한다)', async () => {
  const small = (page) => page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=file]), select, textarea')]
    .filter((n) => n.getClientRects().length && parseFloat(getComputedStyle(n).fontSize) < 16).map((n) => `${n.id || n.className} ${getComputedStyle(n).fontSize}`));
  const add = async (page, name) => { await page.getByRole('button', { name }).first().click(); await page.locator('dialog[open], .sheet-overlay.open').first().waitFor(); };
  for (const [hash, name] of [['#/', '새 여행'], ['#/trip/T1', '장소 추가'], ['#/trip/T1/checklist', null], ['#/trip/T1/reservations', '예약 추가'], ['#/trip/T1/expenses', '지출 추가']]) {
    const page = await open(hash, { touch: true });
    await page.locator('.trip-feature, .tl-item, .check-group, .ticket, .expense-row').first().waitFor();
    if (name) await add(page, name);
    assert.deepEqual(await small(page), [], `${hash} ${name ?? ''}`);
    noProblems();
    await page.close();
  }
});

test('폰: 메뉴·확인 창을 열어도 첫 버튼에 포커스 테두리가 생기지 않는다. 예약 추가는 키보드 없이 맨 위부터 보인다', async () => {
  const page = await open('#/trip/T1', { touch: true });
  const focused = () => page.evaluate(() => document.activeElement.tagName);
  await page.locator('.day-more').tap();
  await page.locator('dialog.action-menu[open]').waitFor();
  assert.equal(await focused(), 'DIALOG', '메뉴');
  assert.equal(await page.locator('dialog.action-menu').evaluate((n) => getComputedStyle(n).outlineStyle), 'none');
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await page.goto(base + '#/trip/T1/reservations');
  await page.getByRole('button', { name: '예약 추가' }).tap();
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor();
  assert.equal(await focused(), 'DIALOG', '예약 추가');
  assert.equal(await dialog.evaluate((n) => n.scrollTop), 0, '제목과 종류가 먼저 보인다');
  noProblems();
  await page.close();
});

test('아이폰: 비어 있는 날짜·시간 칸에 안내 글자가 보이고, 값을 넣으면 사라진다 (사파리는 빈 상자로만 그린다)', { skip: IS_WEBKIT && '윈도우용 WebKit 에는 날짜·시간 칸이 없다' }, async () => {
  const page = await open('#/', { touch: true, userAgent: IPHONE_UA });
  const hint = (selector) => page.locator(selector).evaluate((n) => getComputedStyle(n, '::before').content);
  await page.getByRole('button', { name: '새 여행' }).click();
  assert.equal(await hint('#nt-start'), '"날짜 선택"');
  await page.locator('#nt-start').fill('2027-03-01');
  assert.equal(await hint('#nt-start'), 'none');
  await page.keyboard.press('Escape');
  await page.goto(base + '#/trip/T1/reservations');
  await page.getByRole('button', { name: '예약 추가' }).click();
  assert.equal(await hint('#rs-datetime-time'), '"시각 선택"');
  await page.locator('dialog[open] .quick-times .chip').first().click();
  assert.equal(await hint('#rs-datetime-time'), 'none', '빠른 칩으로 넣어도');
  noProblems();
  await page.close();
  const pc = await open('#/', { width: 1280, height: 800 });
  await pc.getByRole('button', { name: '새 여행' }).click();
  assert.equal(await pc.locator('#nt-start').evaluate((n) => getComputedStyle(n, '::before').content), 'none', '다른 브라우저는 스스로 안내를 보여 준다');
  await pc.close();
});
