// 여행 내보내기 (순수 함수): 여행 하나의 글 자료를 읽을 수 있는 JSON 으로. 사진·첨부 파일 바이트는 넣지 않는다.
export const EXPORT_FORMAT = 'travel-log-trip';
export const EXPORT_VERSION = 1;

// 서버 시각(Timestamp)은 ISO 글자로, undefined 는 뺀다
function plain(value) {
  if (value == null || typeof value !== 'object') return value;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v)]));
}
const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => !keys.includes(k)));

export function tripExport({ trip, days, places, checklist, reservations, expenses }, now = new Date()) {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    trip: plain(without(trip, 'cover')), // 대표 사진은 바이트라 뺀다
    days: plain(days ?? []),
    places: plain((places ?? []).map((p) => without(p, 'routeToNext'))), // 예전 앱이 남긴 쓰지 않는 값
    checklist: plain(checklist ?? []),
    reservations: plain(reservations ?? []),
    expenses: plain(expenses ?? []),
  };
}

export function exportFileName({ title, startDate }) {
  const safe = String(title ?? '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || '여행';
  return `여행로그_${safe}_${startDate}.json`;
}
