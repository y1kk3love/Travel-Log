// 여행 내보내기: 웹은 파일로 내려받고, 앱은 공유 창(드라이브·카카오톡·파일에 저장…)으로 보낸다. 담는 내용은 lib/trip-export.js.
import { readTripData } from './db.js';
import { isNative, shareFile } from './native.js';
import { tripExport, exportFileName } from './lib/trip-export.js';

// 반환: 'downloaded'(웹) | 'shared'(앱)
export async function exportTrip(trip) {
  const name = exportFileName(trip);
  const text = JSON.stringify(tripExport({ trip, ...(await readTripData(trip.id)) }), null, 2);
  if (isNative()) {
    if (!(await shareFile({ name, text }))) throw new Error('share-file-failed');
    return 'shared';
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000); // 내려받기가 시작된 뒤에
  return 'downloaded';
}
