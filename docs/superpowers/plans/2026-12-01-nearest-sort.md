# 일정 "가까운 순으로 정렬" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Day 메뉴에서 그 날 일정을 첫 장소 기준 가까운 순으로 다시 늘어놓고, 알림의 "되돌리기"로 원래 순서로 돌린다.

**Architecture:** 순서 계산은 순수 함수 `js/lib/route-order.js` (가장 가까운 이웃, 직선거리). 화면은 `js/views/planner.js` 의 Day ⋯ 메뉴 항목 하나와 알림(되돌리기). 저장은 기존 `db.reorderPlaces(tripId, [{ id, order }])`.

**Tech Stack:** 순수 ES 모듈, node:test, playwright-core (화면 테스트, `harness/`).

**Spec:** `docs/superpowers/specs/2026-12-01-nearest-sort-design.md`

## Global Constraints

- 거리는 직선거리 `distanceKm` (`js/lib/geo.js`). 구글 API 를 부르지 않는다
- 모든 글(주석·화면 문구·테스트 이름)은 한국어, 해요체
- 고정: 첫 항목(메모가 아닌 첫 장소), 마지막 장소가 숙소(`category === 'stay'`)면 그것도
- 메모(`category === 'note'`)는 바로 앞 장소에 붙어 움직인다. 첫 장소 앞의 메모는 맨 앞에 그대로
- 위치 없는 장소는 정렬 무리 뒤(고정한 마지막 숙소 앞)로, 원래 순서대로
- 알림 문구: `가까운 순으로 정렬했어요 · 이동 {전}km → {후}km` (소수 한 자리), 버튼 `되돌리기`. 그대로면 `이미 가까운 순이에요`

## Review Focus

- 첫 장소에 위치가 없을 때: 첫 장소는 제자리, 출발점은 위치 있는 장소 중 원래 순서상 첫 곳 → Task 1 테스트
- 같은 자리 장소(거리 0)가 여럿일 때: 원래 순서대로 (흔들리지 않게) → Task 1 테스트
- 마지막 숙소 뒤에 메모가 있을 때: 숙소 고정, 메모도 그 뒤에 그대로 → Task 1 테스트
- 이미 가까운 순인 날: 아무것도 저장하지 않고 "이미 가까운 순이에요" → Task 1(빈 업데이트)·Task 2(알림)
- 정렬 뒤 되돌리기 전에 동행이 장소를 더하면: 되돌리기는 정렬했던 항목들의 원래 order 만 다시 쓴다 (새 장소는 그대로). 받아들이는 동작, 테스트 없음

---

### Task 1: 순서 계산 `js/lib/route-order.js`

**Files:**
- Create: `js/lib/route-order.js`
- Test: `tests/route-order.test.js`
- Modify: `sw.js` (`npm run sw:precache`)

**Interfaces:**
- Produces:
  - `nearestOrder(items: Place[]): Place[]` — 그 날 항목(현재 순서)을 받아 새 순서의 같은 객체 배열. Place = `{ id, category, lat, lng }`
  - `routeKm(items: Place[]): number` — 메모·위치 없는 항목을 건너뛰고 이웃한 위치 있는 장소끼리 직선거리 합
  - `orderUpdates(items: Place[]): { id, order }[]` — 배열 자리(0,1,2…)와 `order` 가 다른 항목만

- [ ] **Step 1: 실패하는 테스트** — `tests/route-order.test.js`. 좌표는 한 줄(lat 35, lng 135 + n·0.01)에 두어 손으로 거리를 셀 수 있게:
  - `nearestOrder: 첫 장소에서 가까운 곳부터` — A(0) 다음 원래 순서 D(3)·B(1)·C(2) → `['A','B','C','D']`
  - `nearestOrder: 마지막이 숙소면 제자리` — 원래 [A(0), B(3), C(1), 숙소 H(0.5)] → `['A','C','B','H']` (H 가 가장 가깝지만 마지막에 고정). H 가 숙소가 아니면 `['A','H','C','B']`
  - `nearestOrder: 메모는 앞 장소에 붙는다` — 원래 [A(0), B(3), 메모 m1, C(1)] → `['A','C','B','m1']`; 원래 [메모 m0, A(0), C(2), B(1)] → `['m0','A','B','C']`
  - `nearestOrder: 위치 없는 장소는 뒤로, 원래 순서대로 (숙소 앞)`
  - `nearestOrder: 첫 장소에 위치가 없으면 위치 있는 첫 곳에서 출발`
  - `nearestOrder: 거리가 같으면 원래 순서`
  - `routeKm: 메모·위치 없는 곳은 건너뛰고 합한다` — 값은 `distanceKm` 로 계산하지 말고 손으로 센 근사값(0.01도 ≈ 0.91km at 35°N 경도 차)을 `Math.abs(x - 기대) < 0.01` 로
  - `orderUpdates: 자리가 바뀐 것만` — `[{id:'a',order:0},{id:'b',order:5},{id:'c',order:1.5}]` → `[{id:'b',order:1},{id:'c',order:2}]`; 이미 0,1,2 면 `[]`

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/route-order.test.js` / Expected: `Cannot find module` 로 FAIL

- [ ] **Step 3: 구현** — 메모를 앞 장소에 묶어 "덩어리"로 만든 뒤, 고정 덩어리(첫·마지막 숙소)를 빼고 위치 있는 덩어리를 가장 가까운 이웃으로 고른다(같은 거리는 원래 순서 우선), 위치 없는 덩어리는 원래 순서로 그 뒤에. 덩어리를 펼쳐 돌려준다

- [ ] **Step 4: 통과 확인** — Run: `node --test tests/route-order.test.js` / Expected: PASS. 그리고 `npm run sw:precache` 후 `npm test` 전체 PASS

- [ ] **Step 5: Commit** — `git add js/lib/route-order.js tests/route-order.test.js sw.js && git commit -m "feat(planner): 가까운 순 정렬 계산 (첫 장소·마지막 숙소 고정, 메모는 앞 장소에)"`

### Task 2: Day 메뉴 "가까운 순으로 정렬" + 되돌리기

**Files:**
- Modify: `js/views/planner.js` (Day ⋯ 메뉴 `items`, import)
- Test: `tests-ui/smoke.test.js`

**Interfaces:**
- Consumes: Task 1 의 `nearestOrder`, `routeKm`, `orderUpdates`; `db.reorderPlaces(tripId, updates)`; `toast(message, { action: { label, onClick } })` (`js/toast.js` 의 action 형식을 그대로)

- [ ] **Step 1: 실패하는 화면 테스트** — `일정: Day 메뉴 "가까운 순으로 정렬" 뒤 "되돌리기"로 원래 순서` : harness T1 Day 1 은 이미 가까운 순이라, 먼저 보관함의 `닌텐도 뮤지엄`(P6) 을 `.pool-item[data-id="P6"] .pool-move` 로 Day 1 에 넣는다 (맨 뒤 → 마지막이 숙소가 아니게 됨). 메뉴 → 정렬 → `.timeline .tl-item .tl-name` 이 `['간사이 국제공항 (KIX)', '오사카성', '저녁은 도톤보리에서 자유롭게', '닌텐도 뮤지엄', '호텔 체크인']` (오사카성→우지 ≈35km < 오사카성→교토역 ≈39km), 알림에 `km →`. `되돌리기` → `[... '호텔 체크인', '닌텐도 뮤지엄']` 로 돌아온다

- [ ] **Step 2: 실패 확인** — Run: `node --test --test-name-pattern="가까운 순" tests-ui/smoke.test.js` / Expected: 메뉴 항목을 못 찾아 FAIL

- [ ] **Step 3: 구현** — 메뉴 항목 `{ icon: 'navigation', label: '가까운 순으로 정렬', disabled: 장소(메모 제외) 3곳 미만이거나 위치 있는 곳이 2곳 미만 }`. 누르면: `sorted = nearestOrder(places)`, `updates = orderUpdates(sorted)`; 비었으면 `이미 가까운 순이에요`; 아니면 `reorderPlaces` 후 알림(전·후 `routeKm`), 되돌리기는 `places.map((p) => ({ id: p.id, order: p.order }))` 로 `reorderPlaces`

- [ ] **Step 4: 통과 확인** — Run: `npm run -s lint && npm test && npm run -s test:ui` / Expected: 모두 PASS

- [ ] **Step 5: Commit** — `git add js/views/planner.js tests-ui/smoke.test.js && git commit -m "feat(planner): Day 메뉴에서 가까운 순으로 정렬하고 되돌리기"`
