# 날짜·시간 입력 개선 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 예약·지출·장소의 날짜·시간 칸을 여행 Day 칩, 맥락에 맞는 시작값, 빠른 시간 칩으로 바꿔 폰에서 달력·다이얼을 멀리 돌리지 않게 한다.

**Architecture:** 시작값·날짜 계산은 순수 함수 `js/lib/date-defaults.js`. 화면 조각은 `js/views/date-field.js` 하나(날짜만 / 날짜+시각 / 시각 빠른 칩)로 만들고, 예약(`views/reservations.js`)·지출(`views/expenses.js`)·장소 창(`views/place-sheet.js`)이 쓴다. 저장 값은 지금과 같은 `YYYY-MM-DD` · `YYYY-MM-DDTHH:MM` · `HH:MM` 이라 데이터·규칙은 그대로.

**Tech Stack:** 순수 ES 모듈, `el()` (js/ui.js), node:test, playwright-core (tests-ui)

**Spec:** `docs/superpowers/specs/2026-12-01-date-time-input-design.md`

## Global Constraints

- 저장 형식 그대로: 예약 `datetime`·`checkout`·`arrival` = `YYYY-MM-DDTHH:MM` 또는 null, 지출 `date` = `YYYY-MM-DD`, 장소 `time` = `HH:MM`. 규칙(`firestore.rules`)·데이터 문서는 바꾸지 않는다
- Day 칩 글자: `Day 2 · 2/14 (일)`
- 예약 일시 시작값: 여행 중이면 오늘, 아니면 여행 첫날 / 숙소 15:00 · 항공 09:00 · 식당 12:00 · 기타 비움
- 도착: 출발과 같은 일시. 체크아웃: 체크인 다음 날 11:00 (여행 마지막 날을 넘지 않게)
- 예약 일시를 넣으면 비어 있는(사용자가 넣지 않은) 체크아웃·도착은 따라 채우고, 사용자가 넣은 값은 건드리지 않는다
- 장소 시간은 비움, 앞 장소 기준 추정 시각이 있으면 `~14:20` 칩
- 여행 만들기·기간 고치기 날짜는 그대로, 시간 다이얼은 기본 것 그대로
- CSS: `--fs-*`·`--radius-*` 토큰, 4px 눈금 짝수 간격, 다크 모드는 토큰만. 새 js 파일은 `npm run sw:precache`

## Review Focus

- 날짜만 고르고 시각을 비운 채 저장: 일시가 조용히 사라지면 안 된다 → 시각을 넣으라고 알린다
- 여행 밖 날짜가 들어 있는 기존 예약·지출을 열 때: 값이 바뀌지 않고 "다른 날" 칩에 그 날짜가 보여야 한다
- 기존 예약을 열기만 하고 저장: 시작값이 끼어들어 바뀐 필드로 저장되면 안 된다
- +30분 · +1시간이 자정을 넘을 때: 날짜+시각 칸은 다음 날로 넘어간다
- 체크인이 여행 마지막 날: 체크아웃을 여행 밖으로 채우지 않는다

---

### Task 1: 시작값 계산 `js/lib/date-defaults.js`

**Files:** Create `js/lib/date-defaults.js`, Test `tests/date-defaults.test.js`

**Interfaces — Produces:**
- `tripDefaultDate(dates: string[], today: string) → string` 여행 중이면 today, 아니면 dates[0] ('' if none)
- `reservationStart(type, dates, today) → 'YYYY-MM-DDTHH:MM' | ''` (기타는 '')
- `checkoutFor(checkin, dates) → string` 다음 날 11:00, 다음 날이 마지막 날 뒤면 ''
- `arrivalFor(departure) → string` 같은 값
- `splitDateTime(v) → { date, time }`, `joinDateTime(date, time) → { value, missing: null|'date'|'time' }`
- `shiftDateTime(v, minutes) → string` (자정 넘으면 날짜도), `dayChipLabel(index, date) → 'Day 2 · 2/14 (일)'`
- `newPlaceEstimate(dayPlaces) → 'HH:MM' | null` (그 날 끝에 새 장소를 붙였을 때 estimateTimes 추정)

- [ ] 실패하는 테스트 → 구현 → `node --test tests/date-defaults.test.js` 통과 → 커밋은 끝에 한 번

### Task 2: 입력 조각 `js/views/date-field.js` + CSS

**Interfaces — Produces:**
- `createDateField({ id, dates, value, onChange }) → { field, get value(), touched }` Day 칩 + "다른 날"(기본 달력, 칸 안에 펼침) + 지우기
- `createDateTimeField({ id, dates, value, presets, onChange }) → { field, get value(), set(v), touched, missing() }` Day 칩 + 시각 입력(`#${id}-time`) + 빠른 칩
- `createQuickTimes({ input, presets, estimate }) → element` 시각 입력 아래 빠른 칩 (`~추정`, 프리셋, +30분 · +1시간)
- `set(v)` 는 프로그램이 넣는 값(시작값)이라 touched 를 바꾸지 않는다. 사용자가 고르거나 고치면 touched = true, onChange 호출

### Task 3: 예약 창 연결

- 새 예약: 종류에 따라 일시 시작값 (종류를 바꾸면 사용자가 안 고친 동안 다시 채움). 기존 예약은 열 때 아무것도 채우지 않는다
- 일시가 바뀌면 사용자가 안 고친(빈·자동) 체크아웃·도착을 따라 채운다
- 저장 때 날짜만/시각만이면 알림("시각을 넣어 주세요" / "날짜를 골라 주세요")
- 화면 테스트: 숙소 예약을 Day 칩으로 고르면 15:00, 체크아웃이 다음 날 11:00 으로 채워지고 저장된다. 기존 숙소 위치 테스트도 새 입력으로

### Task 4: 지출·보낸 돈 날짜

- `ex-date`: Day 칩 (시작값은 지금과 같이 여행 중이면 오늘, 아니면 첫날), `tr-date`: Day 칩 (시작값은 지금처럼 오늘 — 미리 보낸 돈은 여행 전이 많다)

### Task 5: 장소 창 시간 빠른 칩

- planner `openSheet` 가 `estimate` 를 넘긴다: 기존 장소면 그 장소의 추정 시각(estimated 일 때), 새 장소면 `newPlaceEstimate(그 날 장소)`
- `#ps-time` 아래 `createQuickTimes`

### Task 6: 마무리

- `npm run sw:precache`, `npm run lint`, `npm test`, `npm run test:ui`, 폰 너비 harness 로 확인
