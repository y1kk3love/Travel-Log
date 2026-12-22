import {
  collection, doc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, getDocsFromServer, getDocFromCache, getDocsFromCache, query, where, orderBy, limit,
  onSnapshot, writeBatch, serverTimestamp, waitForPendingWrites, getCountFromServer, getAggregateFromServer, count, sum, increment, arrayUnion, arrayRemove, Bytes,
} from './firebase-sdk.js';
import { db, auth } from './firebase.js';
import { dayList, addDays, toDateStr } from './lib/dates.js';
import { nextOrder } from './lib/order.js';
import { sortTripsByStart } from './lib/members.js';
import { planScheduleChange } from './lib/schedule.js';
import { settleSoon, preferWithin } from './lib/settle.js';
import { withoutPlaces, linkedIds, linkFields } from './lib/reservation-links.js';
import { chunk } from './lib/pool.js';
import { addCleanup, removeCleanup, parseCleanups } from './lib/cleanup.js';
import { isPersonalByDefault } from './lib/checklist.js';

// 현재 로그인 사용자 (여행 소유자·동행 판정에 쓴다)
function me() {
  const u = auth.currentUser;
  if (!u) throw new Error('not-signed-in');
  return { uid: u.uid, email: (u.email ?? '').toLowerCase() };
}

const DEFAULT_CHECKLIST = [
  { group: '출발 전', items: ['여권 유효기간 확인', '항공권 예약', '숙소 예약', '환전 · 트래블 카드 충전', '유심 / 이심 구매'] },
  { group: '짐', items: ['보조 배터리', '돼지코 어댑터', '상비약'] },
];

const tripsCol = () => collection(db, 'trips');
const tripDoc = (tripId) => doc(db, 'trips', tripId);
const sub = (tripId, name) => collection(db, 'trips', tripId, name);
const docsOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const byOrder = (a, b) => a.order - b.order;
const logError = (err) => console.error('[db]', err);

// ---------- 오프라인에서도 멈추지 않는 읽기·쓰기 ----------
// Firestore 는 쓰기를 먼저 기기 캐시에 반영하지만, 쓰기 약속은 서버가 확인해야 끝난다. 오프라인이면 끝나지 않아
// 저장 창이 닫히지 않고 다시 누르면 두 번 저장됐다. 서버 확인은 잠깐만 기다리고 넘어가며(연결되면 올라간다),
// 넘어간 뒤의 실패는 onLateWriteError 로 등록한 곳(app.js 의 알림)에 알린다.
const WRITE_WAIT_MS = 1000;
const READ_WAIT_MS = 2500;
let lateWriteError = logError;
export function onLateWriteError(handler) { lateWriteError = handler; }

// 아직 서버에 올라가지 않은 쓰기(오프라인에서 저장한 것)가 있는가. 없으면 바로, 있으면 ms 동안 올라가길 기다려 본다.
// 로그아웃은 기기 캐시를 지우므로, 남은 쓰기가 있으면 먼저 알려 준다.
export function hasUnsyncedWrites(ms = 3000) {
  return preferWithin(waitForPendingWrites(db).then(() => false), () => true, ms);
}
const save = (write) => settleSoon(write, { ms: WRITE_WAIT_MS, onLateError: (err) => lateWriteError(err) });
// 쓰기 전에 필요한 읽기(순서 계산·함께 지울 문서 찾기): 서버가 늦거나 안 되면 기기 캐시로
const readDocs = (q) => preferWithin(getDocs(q), () => getDocsFromCache(q), READ_WAIT_MS);
const readDoc = (ref) => preferWithin(getDoc(ref), () => getDocFromCache(ref), READ_WAIT_MS);

// ---------- 나중에 마저 지우기 ----------
// 장소·Day·예약을 지울 때 딸린 사진·썸네일·서류는 먼저 "무엇이 있는지" 읽어야 지운다. 오프라인이거나 망이 느려 기기 캐시로
// 읽으면, 이 기기에서 한 번도 안 연 사진은 목록에 없어 서버에 남는다(안 보이는데 저장 공간만 차지).
// 캐시로 읽었으면 적어 두었다가(lib/cleanup.js) 연결된 뒤 서버에서 다시 찾아 지운다. 지우기 자체는 오프라인에서도 된다.
const CLEANUP_KEY = 'tl.cleanup';
const loadCleanups = () => { try { return parseCleanups(globalThis.localStorage?.getItem(CLEANUP_KEY)); } catch { return []; } };
const storeCleanups = (list) => { try { globalThis.localStorage?.setItem(CLEANUP_KEY, JSON.stringify(list)); } catch { /* 저장 못 해도 지우기는 계속 */ } };
async function readForDelete(q, entry) {
  let fromCache = false;
  const snap = await preferWithin(getDocs(q), () => { fromCache = true; return getDocsFromCache(q); }, READ_WAIT_MS);
  if (fromCache || snap.metadata?.fromCache) storeCleanups(addCleanup(loadCleanups(), entry)); // 오프라인이면 getDocs 도 캐시로 답한다
  return snap;
}
// 앱을 열 때와 다시 연결됐을 때 부른다. 아직 오프라인이면 그대로 두고 다음에 다시 한다
let sweeping = false;
export async function sweepCleanups() {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const e of loadCleanups()) {
      try {
        const snap = await getDocsFromServer(query(sub(e.tripId, e.col), where(e.field, '==', e.value)));
        for (const part of chunk(snap.docs, 400)) {
          const batch = writeBatch(db);
          part.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
        storeCleanups(removeCleanup(loadCleanups(), e));
      } catch (err) {
        // 여행이 지워졌거나 내가 동행에서 빠졌으면 더 할 일이 없다. 그 밖(오프라인 등)은 다음 기회에
        if (err?.code === 'permission-denied' || err?.code === 'not-found') storeCleanups(removeCleanup(loadCleanups(), e));
        else { logError(err); return; }
      }
    }
  } finally { sweeping = false; }
}
// 장소들에 딸린 사진과 썸네일을 배치에 "지우기"로 더한다
async function deletePlaceBlobs(batch, tripId, placeIds) {
  const snaps = await Promise.all(placeIds.flatMap((pid) => ['photos', 'thumbs'].map((name) => readForDelete(
    query(sub(tripId, name), where('placeId', '==', pid)), { tripId, col: name, field: 'placeId', value: pid }))));
  snaps.forEach((s) => s.docs.forEach((d) => batch.delete(d.ref)));
}

// ---------- trips ----------
// 내가 동행으로 들어 있는 여행만. (array-contains + orderBy는 복합 색인이 필요해서 정렬은 클라이언트에서)
export function watchTrips(cb, onError = logError) {
  const q = query(tripsCol(), where('memberEmails', 'array-contains', me().email));
  return onSnapshot(q, (s) => cb(sortTripsByStart(docsOf(s))), onError);
}

// 관리자(사이트 주인) 전용: 동행 여부와 상관없이 모든 여행 (규칙이 사이트 주인에게만 전체 목록을 허용한다)
export function watchAllTrips(cb, onError = logError) {
  return onSnapshot(tripsCol(), (s) => cb(sortTripsByStart(docsOf(s))), onError);
}

// 로그인한 계정이 이 사이트를 쓸 수 있는지: 사이트 주인이거나, 초대 목록에 있거나, 어떤 여행의 동행이거나.
export async function canUseApp(isSiteOwner) {
  if (isSiteOwner) return true;
  const { email } = me();
  try {
    const allowed = await readDoc(doc(db, 'allowedUsers', email)); // 오프라인으로 앱을 켜도 캐시로 바로 통과
    if (allowed.exists()) return true;
  } catch (err) { logError(err); }
  try {
    const snap = await readDocs(query(tripsCol(), where('memberEmails', 'array-contains', email), limit(1)));
    return !snap.empty;
  } catch (err) { logError(err); return false; }
}

// ---------- profiles (닉네임) ----------
// profiles/{email}: { uid, nickname, updatedAt }. 처음 로그인하면 Google 이름을 기본 닉네임으로 넣는다.
export async function ensureProfile(user) {
  const email = (user.email ?? '').toLowerCase();
  if (!email) return;
  const ref = doc(db, 'profiles', email);
  const photoURL = user.photoURL ?? null;
  try {
    const snap = await readDoc(ref);
    if (!snap.exists()) {
      await save(setDoc(ref, { uid: user.uid, nickname: (user.displayName ?? '').trim().slice(0, 20), photoURL, updatedAt: serverTimestamp() }));
    } else if ((snap.data().photoURL ?? null) !== photoURL) {
      // Google 프로필 사진이 바뀌면 따라간다 (닉네임은 건드리지 않는다)
      await save(setDoc(ref, { uid: user.uid, photoURL, updatedAt: serverTimestamp() }, { merge: true }));
    }
  } catch (err) { logError(err); }
}

export function watchMyProfile(cb, onError = logError) {
  const { email } = me();
  return onSnapshot(doc(db, 'profiles', email), (s) => cb(s.exists() ? s.data() : null), onError);
}

export function setNickname(nickname) {
  const { uid, email } = me();
  return save(setDoc(doc(db, 'profiles', email), { uid, nickname, updatedAt: serverTimestamp() }, { merge: true }));
}

// 여러 이메일의 프로필을 한 번에 (없는 사람은 null)
export async function getProfiles(emails) {
  const entries = await Promise.all(emails.map(async (email) => {
    try { const s = await readDoc(doc(db, 'profiles', email)); return [email, s.exists() ? s.data() : null]; }
    catch (err) { logError(err); return [email, null]; }
  }));
  return Object.fromEntries(entries);
}

// ---------- members (동행) ----------
export async function addMember(tripId, email) {
  const batch = writeBatch(db);
  batch.update(tripDoc(tripId), { memberEmails: arrayUnion(email) });
  batch.set(doc(db, 'allowedUsers', email), { invitedAt: serverTimestamp(), invitedBy: me().uid }, { merge: true });
  await save(batch.commit());
}

export function removeMember(tripId, email) {
  return save(updateDoc(tripDoc(tripId), { memberEmails: arrayRemove(email) }));
}

export function watchTrip(tripId, cb, onError = logError) {
  return onSnapshot(tripDoc(tripId), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null), onError);
}

export async function createTrip({ title, startDate, endDate }) {
  const days = dayList(startDate, endDate);
  if (!title.trim() || days.length === 0) throw new Error('invalid-trip');
  const ref = doc(tripsCol());
  const batch = writeBatch(db);
  const { uid, email } = me();
  batch.set(ref, {
    title: title.trim(), startDate, endDate, createdAt: serverTimestamp(),
    ownerUid: uid, ownerEmail: email, memberEmails: [email],
  });
  for (const day of days) batch.set(doc(sub(ref.id, 'days')), day);
  DEFAULT_CHECKLIST.forEach((g, groupOrder) => g.items.forEach((text, order) => {
    // 여권·짐처럼 사람마다 챙길 것은 "각자" 항목으로 (lib/checklist.js)
    batch.set(doc(sub(ref.id, 'checklist')), { group: g.group, groupOrder, order, text, done: false, ...(isPersonalByDefault(text) ? { personal: true, doneBy: [] } : {}) });
  }));
  await save(batch.commit());
  return ref.id;
}

// 여행 제목·기간 수정. 기존 Day는 순서대로 새 날짜를 받고, 늘어난 날은 추가, 줄어든 뒤쪽 Day는 장소·사진과 함께 지운다.
export async function updateTripSchedule(tripId, { title, startDate, endDate }) {
  const days = docsOf(await readDocs(query(sub(tripId, 'days'), orderBy('order'))));
  const plan = planScheduleChange(days, startDate, endDate);
  if (!plan) throw new Error('invalid-range');
  const batch = writeBatch(db);
  batch.update(tripDoc(tripId), { title: title.trim(), startDate, endDate });
  plan.redate.forEach((d) => batch.update(doc(sub(tripId, 'days'), d.id), { date: d.date, order: d.order }));
  plan.add.forEach((d) => batch.set(doc(sub(tripId, 'days')), d));
  for (const dayId of plan.remove) {
    const placesSnap = await readDocs(query(sub(tripId, 'places'), where('dayId', '==', dayId)));
    await deletePlaceBlobs(batch, tripId, placesSnap.docs.map((p) => p.id));
    placesSnap.docs.forEach((p) => batch.delete(p.ref));
    if (placesSnap.size) await unlinkReservations(batch, tripId, placesSnap.docs.map((d) => d.id));
    batch.delete(doc(sub(tripId, 'days'), dayId));
  }
  await save(batch.commit());
  return plan;
}

// 기간을 줄일 때 사라질 Day의 장소 수 (확인 대화상자용)
export async function countPlacesInDays(tripId, dayIds) {
  let n = 0;
  for (const dayId of dayIds) n += (await readDocs(query(sub(tripId, 'places'), where('dayId', '==', dayId)))).size;
  return n;
}

// 대표 사진: 작게 줄인 JPEG 바이트를 여행 문서에 직접 둔다 (홈 목록에서 추가 읽기 없이 보이도록). null이면 제거.
export function setTripCover(tripId, bytes) {
  return save(updateDoc(tripDoc(tripId), { cover: bytes ? Bytes.fromUint8Array(bytes) : null }));
}

export function coverBytes(trip) {
  return trip?.cover instanceof Bytes ? trip.cover.toUint8Array() : null;
}

// 여행 안 문서를 모두 지우고 여행을 지운다. 배치는 500개까지라 450개씩 나누고, 여행 문서는 맨 마지막에
// (규칙이 하위 문서를 지울 때 여행 문서로 멤버인지 보므로 먼저 지우면 나머지가 막힌다).
// 지울 문서 목록은 서버에서만 읽는다 (느린 망에서 기기 캐시로 넘어가면 캐시에 없던 사진·서류가 지워지지 않고 남는다).
// 오프라인이면 code 'unavailable' 로 실패한다.
export async function deleteTrip(tripId) {
  const snaps = await Promise.all(['days', 'places', 'photos', 'thumbs', 'checklist', 'reservations', 'expenses', 'files'].map((name) => getDocsFromServer(sub(tripId, name))));
  const refs = snaps.flatMap((s) => s.docs.map((d) => d.ref));
  const groups = chunk(refs, 450);
  for (const [i, group] of groups.entries()) {
    const batch = writeBatch(db);
    group.forEach((ref) => batch.delete(ref));
    if (i === groups.length - 1) batch.delete(tripDoc(tripId));
    await save(batch.commit());
  }
  if (!groups.length) await save(deleteDoc(tripDoc(tripId)));
}

// 여행 내보내기용: 딸린 자료를 서버에서 모두 읽는다 (사진·첨부 파일 제외). 기기 캐시로 읽으면 빠진 것이 있어도 모르므로 오프라인이면 실패한다
export async function readTripData(tripId) {
  const names = ['days', 'places', 'checklist', 'reservations', 'expenses'];
  const snaps = await Promise.all(names.map((name) => getDocsFromServer(sub(tripId, name))));
  const data = Object.fromEntries(names.map((name, i) => [name, docsOf(snaps[i])]));
  data.days.sort(byOrder);
  data.places.sort(byOrder);
  return data;
}

// 오프라인이면 서버 카운트가 실패하므로 캐시된 문서를 세어 대신 채운다
async function tripStatsFromCache(tripId) {
  const [days, places, checklist, reservations] = await Promise.all(
    ['days', 'places', 'checklist', 'reservations'].map((name) => getDocs(sub(tripId, name))));
  return {
    days: days.size, places: places.size,
    checklistTotal: checklist.size, checklistDone: checklist.docs.filter((d) => d.data().done).length,
    reservations: reservations.size,
  };
}

export async function tripStats(tripId) {
  try {
    const [days, places, total, done, reservations] = await Promise.all([
      getCountFromServer(sub(tripId, 'days')),
      getCountFromServer(sub(tripId, 'places')),
      getCountFromServer(sub(tripId, 'checklist')),
      getCountFromServer(query(sub(tripId, 'checklist'), where('done', '==', true))),
      getCountFromServer(sub(tripId, 'reservations')),
    ]);
    return {
      days: days.data().count, places: places.data().count,
      checklistTotal: total.data().count, checklistDone: done.data().count,
      reservations: reservations.data().count,
    };
  } catch (err) {
    logError(err);
    try { return await tripStatsFromCache(tripId); } catch (err2) { logError(err2); return null; }
  }
}

// 장소가 지워질 때 그 장소를 예약 연결에서 뺀다 (배치에 추가). 예약은 여행마다 몇십 개라 전부 읽어 거른다.
// 예전에는 한 개 연결(linkedPlaceId)만 풀어서 숙소 여러 박 연결(linkedPlaceIds)에 지운 장소가 남았다.
async function unlinkReservations(batch, tripId, placeIds) {
  const gone = new Set(placeIds);
  const snap = await readDocs(sub(tripId, 'reservations'));
  snap.docs.forEach((d) => {
    const r = d.data();
    if (linkedIds(r).some((id) => gone.has(id))) batch.update(d.ref, linkFields(withoutPlaces(r, placeIds)));
  });
}

// ---------- days ----------
export function watchDays(tripId, cb, onError = logError) {
  return onSnapshot(query(sub(tripId, 'days'), orderBy('order')), (s) => cb(docsOf(s)), onError);
}

export async function addDay(tripId) {
  const days = docsOf(await readDocs(query(sub(tripId, 'days'), orderBy('order'))));
  const last = days[days.length - 1];
  const date = last ? addDays(last.date, 1) : toDateStr(new Date());
  const batch = writeBatch(db);
  batch.set(doc(sub(tripId, 'days')), { date, order: days.length });
  batch.update(tripDoc(tripId), { endDate: date });
  await save(batch.commit());
}

// Day를 지우면 그 날 장소도 지우고, 남은 Day는 첫 날부터 이어지는 날짜로 다시 매긴다.
export async function deleteDay(tripId, dayId) {
  const [daysSnap, placesSnap] = await Promise.all([
    readDocs(query(sub(tripId, 'days'), orderBy('order'))),
    readDocs(query(sub(tripId, 'places'), where('dayId', '==', dayId))),
  ]);
  const remaining = docsOf(daysSnap).filter((d) => d.id !== dayId);
  if (remaining.length === 0) throw new Error('last-day');
  const batch = writeBatch(db);
  await deletePlaceBlobs(batch, tripId, placesSnap.docs.map((d) => d.id));
  placesSnap.docs.forEach((d) => batch.delete(d.ref));
  if (placesSnap.size) await unlinkReservations(batch, tripId, placesSnap.docs.map((d) => d.id));
  batch.delete(doc(sub(tripId, 'days'), dayId));
  const first = remaining[0].date;
  remaining.forEach((d, i) => {
    const date = addDays(first, i);
    if (d.order !== i || d.date !== date) batch.update(doc(sub(tripId, 'days'), d.id), { order: i, date });
  });
  batch.update(tripDoc(tripId), { startDate: first, endDate: addDays(first, remaining.length - 1) });
  await save(batch.commit());
}

// ---------- places ----------
export function watchPlaces(tripId, cb, onError = logError) {
  return onSnapshot(sub(tripId, 'places'), (s) => cb(docsOf(s).sort(byOrder)), onError);
}

export async function addPlace(tripId, data) {
  const sameDay = docsOf(await readDocs(query(sub(tripId, 'places'), where('dayId', '==', data.dayId))));
  const ref = doc(sub(tripId, 'places')); // 아이디는 기기에서 바로 정해진다 (오프라인에서도 사진을 이어 붙일 수 있게)
  await save(setDoc(ref, {
    name: '', time: null, stayMinutes: null, category: 'sight', memo: '',
    lat: null, lng: null, address: null,
    ...data, order: data.order ?? nextOrder(sameDay), // 자리를 정해 주면(예약→일정) 그대로, 아니면 그 날의 끝
  }));
  return ref.id;
}

export function updatePlace(tripId, placeId, data) {
  return save(updateDoc(doc(sub(tripId, 'places'), placeId), data));
}

export async function deletePlace(tripId, placeId) {
  const batch = writeBatch(db);
  await deletePlaceBlobs(batch, tripId, [placeId]);
  await unlinkReservations(batch, tripId, [placeId]);
  batch.delete(doc(sub(tripId, 'places'), placeId));
  await save(batch.commit());
}

// 장소를 다른 Day로 옮긴다 (옮긴 Day의 맨 뒤로)
export async function movePlaceToDay(tripId, placeId, dayId) {
  const sameDay = docsOf(await readDocs(query(sub(tripId, 'places'), where('dayId', '==', dayId))));
  await save(updateDoc(doc(sub(tripId, 'places'), placeId), { dayId, order: nextOrder(sameDay) }));
}

// 장소·메모 여러 개를 한 Day 로 (dayId 가 null 이면 보관함으로). 준 순서대로 맨 뒤에 붙는다 (한 배치)
export async function movePlacesToDay(tripId, placeIds, dayId) {
  if (!placeIds.length) return;
  const there = docsOf(await readDocs(query(sub(tripId, 'places'), where('dayId', '==', dayId))));
  let order = nextOrder(there);
  const batch = writeBatch(db);
  for (const id of placeIds) batch.update(doc(sub(tripId, 'places'), id), { dayId, order: order++ });
  await save(batch.commit());
}
export const movePlacesToPool = (tripId, placeIds) => movePlacesToDay(tripId, placeIds, null);

// 같은 위치를 여러 장소에 (같은 예약의 체크인·숙박·체크아웃은 한 호텔이다). 위치 필드만 고친다
export async function setPlacesLocation(tripId, placeIds, { lat, lng, address = null, placeId = null }) {
  if (!placeIds.length) return;
  const batch = writeBatch(db);
  for (const id of placeIds) batch.update(doc(sub(tripId, 'places'), id), { lat, lng, address, placeId });
  await save(batch.commit());
}

// ---------- photos ----------
// 사진은 긴 변 1280px JPEG 바이트를 Firestore 문서에 직접 저장한다 (Storage는 카드 등록이 필요해서 쓰지 않는다).
// trips/{tripId}/photos/{photoId}: { placeId, data: Bytes, width, height, size, createdAt } (size 는 바이트 길이, 예전 사진엔 없음)
// trips/{tripId}/thumbs/{photoId}: { placeId, data: Bytes(작게 줄인 것), width, height, size, createdAt } — 사진과 같은 아이디.
// 장소 창은 썸네일만 받아 보여 주고, 원본(수백 KB)은 눌러 크게 볼 때만 받는다 (로밍 중 데이터·기기 캐시를 아낀다).
const byCreated = (a, b) => (a.createdAt?.toMillis?.() ?? Infinity) - (b.createdAt?.toMillis?.() ?? Infinity); // 방금 올린 것(서버 시각 전)은 맨 뒤
const blobOf = (p) => ({ id: p.id, width: p.width, height: p.height, createdAt: p.createdAt ?? null, bytes: p.data instanceof Bytes ? p.data.toUint8Array() : new Uint8Array() });

// cb(썸네일 목록, { fromCache }): fromCache 면 아직 서버 답이 아니라 기기 캐시에 있던 것만 온 것이다
export function watchThumbs(tripId, placeId, cb, onError = logError) {
  return onSnapshot(query(sub(tripId, 'thumbs'), where('placeId', '==', placeId)),
    (s) => cb(docsOf(s).map(blobOf).sort(byCreated), { fromCache: !!s.metadata?.fromCache }), onError);
}

// 그 장소의 원본 사진 전부 (썸네일이 없는 예전 사진에 썸네일을 만들어 줄 때만 쓴다)
export async function listPhotos(tripId, placeId) {
  const snap = await readDocs(query(sub(tripId, 'photos'), where('placeId', '==', placeId)));
  return docsOf(snap).map(blobOf).sort(byCreated);
}

// 원본 한 장 (한 번 받은 사진은 오프라인에서도 캐시로 열린다). 없으면 null
export async function getPhoto(tripId, photoId) {
  const s = await readDoc(doc(sub(tripId, 'photos'), photoId));
  return s.exists() ? blobOf({ id: s.id, ...s.data() }) : null;
}

const thumbDoc = (placeId, thumb, createdAt) => ({
  placeId, data: Bytes.fromUint8Array(thumb.bytes), width: thumb.width, height: thumb.height, size: thumb.bytes.length, createdAt,
});

// thumb: { bytes, width, height } (js/photo.js makeThumb). 못 만들었으면 null — 다음에 장소 창을 열 때 다시 만든다
export async function addPhoto(tripId, { placeId, bytes, width, height, thumb = null }) {
  const batch = writeBatch(db);
  const ref = doc(sub(tripId, 'photos'));
  batch.set(ref, { placeId, data: Bytes.fromUint8Array(bytes), width, height, size: bytes.length, createdAt: serverTimestamp() });
  if (thumb) batch.set(doc(sub(tripId, 'thumbs'), ref.id), thumbDoc(placeId, thumb, serverTimestamp()));
  batch.update(doc(sub(tripId, 'places'), placeId), { photoCount: increment(1) });
  await save(batch.commit());
  return ref.id;
}

// 예전 사진(썸네일 없음)에 썸네일을 채운다. 순서가 바뀌지 않게 원본의 올린 시각을 그대로 쓴다
export function addThumb(tripId, photoId, { placeId, thumb, createdAt = null }) {
  return save(setDoc(doc(sub(tripId, 'thumbs'), photoId), thumbDoc(placeId, thumb, createdAt ?? serverTimestamp())));
}

export async function deletePhoto(tripId, photoId, placeId) {
  const batch = writeBatch(db);
  batch.delete(doc(sub(tripId, 'photos'), photoId));
  batch.delete(doc(sub(tripId, 'thumbs'), photoId));
  batch.update(doc(sub(tripId, 'places'), placeId), { photoCount: increment(-1) });
  await save(batch.commit());
}

// 원본이 이미 지워진 썸네일만 남았을 때 (옛 앱은 썸네일을 모르고 원본만 지운다)
export function deleteThumb(tripId, photoId) {
  return save(deleteDoc(doc(sub(tripId, 'thumbs'), photoId)));
}

export async function reorderPlaces(tripId, updates) {
  if (!updates.length) return;
  const batch = writeBatch(db);
  updates.forEach((u) => batch.update(doc(sub(tripId, 'places'), u.id), { order: u.order }));
  await save(batch.commit());
}

// ---------- checklist ----------
export function watchChecklist(tripId, cb, onError = logError) {
  return onSnapshot(sub(tripId, 'checklist'), (s) => cb(docsOf(s)), onError);
}

// order·done 을 주면 그대로 (지운 항목 되돌리기), 아니면 그룹 맨 끝에 체크 안 된 채로.
// personal: 사람마다 따로 체크하는 "각자" 항목 (doneBy 에 체크한 사람 이메일, lib/checklist.js)
export async function addChecklistItem(tripId, { group, groupOrder, text, order = null, done = false, personal = false, doneBy = [] }) {
  const inGroup = order == null ? docsOf(await readDocs(query(sub(tripId, 'checklist'), where('group', '==', group)))) : [];
  const ref = doc(sub(tripId, 'checklist'));
  await save(setDoc(ref, { group, groupOrder, order: order ?? nextOrder(inGroup), text, done: !!done, ...(personal ? { personal: true, doneBy } : {}) }));
  return ref.id;
}

// "각자" 항목에서 내 체크만 넣고 뺀다 (동행이 동시에 체크해도 서로 지우지 않게 배열 연산으로). done: 그 뒤 동행 모두가 체크했나
export function setMyCheck(tripId, itemId, { checked, done }) {
  const { email } = me();
  return save(updateDoc(doc(sub(tripId, 'checklist'), itemId), { doneBy: checked ? arrayUnion(email) : arrayRemove(email), done: !!done }));
}

export function updateChecklistItem(tripId, itemId, data) {
  return save(updateDoc(doc(sub(tripId, 'checklist'), itemId), data));
}

export function deleteChecklistItem(tripId, itemId) {
  return save(deleteDoc(doc(sub(tripId, 'checklist'), itemId)));
}

export async function renameChecklistGroup(tripId, from, to) {
  const snap = await readDocs(query(sub(tripId, 'checklist'), where('group', '==', from)));
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.update(d.ref, { group: to }));
  await save(batch.commit());
}

export async function deleteChecklistGroup(tripId, group) {
  const snap = await readDocs(query(sub(tripId, 'checklist'), where('group', '==', group)));
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await save(batch.commit());
}

// ---------- reservations ----------
export function watchReservations(tripId, cb, onError = logError) {
  return onSnapshot(sub(tripId, 'reservations'), (s) => cb(docsOf(s)), onError);
}

// 예약을 저장하면서 자동으로 만든 일정 장소도 같은 배치로 (예약 저장이 실패하면 장소만 남던 것을 막는다).
// newPlaces: [{ dayId, time, name, category, memo, order, ... }]. 만든 장소들은 예약의 연결(linkedPlaceIds)이 된다.
// 있는 예약(id)을 고칠 때 data 는 바뀐 필드만 준다 (동행이 그 사이 고친 다른 필드를 덮어쓰지 않게, lib/changes.js).
export async function saveReservation(tripId, id, data, newPlaces = []) {
  const batch = writeBatch(db);
  const placeIds = newPlaces.map((p) => {
    const ref = doc(sub(tripId, 'places'));
    batch.set(ref, { name: '', time: null, stayMinutes: null, category: 'sight', memo: '', lat: null, lng: null, address: null, ...p });
    return ref.id;
  });
  const full = placeIds.length ? { ...data, ...linkFields(placeIds) } : data;
  const ref = id ? doc(sub(tripId, 'reservations'), id) : doc(sub(tripId, 'reservations'));
  if (id) batch.update(ref, full);
  else batch.set(ref, { type: 'etc', title: '', datetime: null, arrival: null, checkout: null, code: '', note: '', linkedPlaceId: null, linkedPlaceIds: [], flightNumber: null, fromAirport: '', toAirport: '', ...full });
  await save(batch.commit());
  return { id: ref.id, placeIds };
}

export async function deleteReservation(tripId, id) {
  const files = await readForDelete(query(sub(tripId, 'files'), where('reservationId', '==', id)), { tripId, col: 'files', field: 'reservationId', value: id });
  const batch = writeBatch(db);
  files.docs.forEach((f) => batch.delete(f.ref));
  batch.delete(doc(sub(tripId, 'reservations'), id));
  await save(batch.commit());
}

// ---------- expenses (지출) ----------
// trips/{tripId}/expenses/{id}: { title, amount, currency, category, date, paidBy, sharedWith, note, createdAt }
export function watchExpenses(tripId, cb, onError = logError) {
  return onSnapshot(sub(tripId, 'expenses'), (s) => cb(docsOf(s)), onError);
}

export async function addExpense(tripId, data) {
  const ref = doc(sub(tripId, 'expenses'));
  await save(setDoc(ref, {
    title: '', amount: 0, currency: 'KRW', category: 'etc', date: null, paidBy: me().email, sharedWith: [], note: '',
    ...data, createdAt: serverTimestamp(),
  }));
  return ref.id;
}

export function updateExpense(tripId, id, data) {
  return save(updateDoc(doc(sub(tripId, 'expenses'), id), data));
}

export function deleteExpense(tripId, id) {
  return save(deleteDoc(doc(sub(tripId, 'expenses'), id)));
}

// 여행별 환율 (외화 1단위당 원화). 사용자가 고칠 수 있다.
export function setTripRates(tripId, rates) {
  return save(updateDoc(tripDoc(tripId), { rates }));
}

// ---------- files (예약 서류: 항공권 PDF, 바우처, 여권 사본) ----------
// trips/{tripId}/files/{fileId}: { reservationId, name, type, size, data: Bytes, createdAt }
// 목록은 예약 문서의 files 배열(메타데이터)로 보고, 바이트는 열 때만 받는다 (한 번 받으면 오프라인 캐시에 남는다).
export const FILE_MAX_BYTES = 950 * 1024; // Firestore 문서 1MiB 한도 아래

export async function addReservationFile(tripId, reservationId, { name, type, bytes }) {
  if (bytes.length > FILE_MAX_BYTES) throw new Error('too-large');
  const batch = writeBatch(db);
  const ref = doc(sub(tripId, 'files'));
  const meta = { id: ref.id, name, type, size: bytes.length };
  batch.set(ref, { reservationId, name, type, size: bytes.length, data: Bytes.fromUint8Array(bytes), createdAt: serverTimestamp() });
  batch.update(doc(sub(tripId, 'reservations'), reservationId), { files: arrayUnion(meta) });
  await save(batch.commit());
  return ref.id;
}

export async function getReservationFile(tripId, fileId) {
  const s = await readDoc(doc(sub(tripId, 'files'), fileId)); // 한 번 연 서류는 오프라인에서도 캐시로 열린다
  if (!s.exists()) return null;
  const d = s.data();
  return { name: d.name, type: d.type, bytes: d.data.toUint8Array() };
}

// meta 는 예약 문서 files 배열의 항목 그대로 (arrayRemove 는 내용이 같아야 지워진다)
export async function deleteReservationFile(tripId, reservationId, meta) {
  const batch = writeBatch(db);
  batch.delete(doc(sub(tripId, 'files'), meta.id));
  batch.update(doc(sub(tripId, 'reservations'), reservationId), { files: arrayRemove(meta) });
  await save(batch.commit());
}

// 사이트 주인용: 여행들의 문서 크기를 합산 (Firestore 저장 한도 1 GiB 대비). 작은 문서 수만큼 읽기를 쓰므로 버튼으로만 부른다.
// all: 사이트 주인은 동행이 아닌 여행(초대 계정이 만든 것)까지 전부 센다. 아니면 내가 동행인 여행만 (규칙이 그것만 허용한다)
export async function estimateStorage({ all = false } = {}) {
  const { docSize, aggregateSize } = await import('./lib/firestore-size.js');
  const trips = await getDocs(all ? tripsCol() : query(tripsCol(), where('memberEmails', 'array-contains', me().email)));
  let bytes = 0, docs = 0;
  const add = (snap) => snap.docs.forEach((d) => { bytes += docSize(d.ref.path, d.data()); docs += 1; });
  add(trips);
  await Promise.all(trips.docs.map(async (t) => {
    (await Promise.all(['days', 'places', 'checklist', 'reservations', 'expenses'].map((name) => getDocs(sub(t.id, name))))).forEach(add);
    // 사진·썸네일·서류: 바이트를 내려받지 않고 서버에 개수와 size 합계만 묻는다
    await Promise.all(['photos', 'thumbs', 'files'].map(async (name) => {
      const [all, sized] = await Promise.all([
        getCountFromServer(sub(t.id, name)),
        getAggregateFromServer(query(sub(t.id, name), where('size', '>=', 0)), { count: count(), bytes: sum('size') }),
      ]);
      const agg = sized.data();
      if (agg.count === all.data().count) { bytes += aggregateSize(name, agg); docs += agg.count; return; }
      // size 가 없는 예전 문서가 섞여 있으면 이번만 내려받아 합산하고 size 를 채워 둔다 (다음부터는 가볍게)
      const snap = await getDocs(sub(t.id, name));
      add(snap);
      fillSizes(snap);
    }));
  }));
  return { bytes, docs, trips: trips.size };
}

function fillSizes(snap) {
  const missing = snap.docs.filter((d) => typeof d.data().size !== 'number' && d.data().data);
  chunk(missing, 450).forEach((part) => {
    const batch = writeBatch(db);
    part.forEach((d) => batch.update(d.ref, { size: d.data().data.toUint8Array().length }));
    batch.commit().catch(logError);
  });
}

// ---------- 초대 목록 관리 (사이트 주인) ----------
// allowedUsers/{email}: { invitedAt, invitedBy, canCreate? }. canCreate 가 켜진 계정은 새 여행을 만들 수 있다 (규칙에서도 검사).
export async function myAllowedEntry() {
  try { const s = await readDoc(doc(db, 'allowedUsers', me().email)); return s.exists() ? s.data() : null; }
  catch (err) { logError(err); return null; }
}

export function watchAllowedUsers(cb, onError = logError) {
  return onSnapshot(collection(db, 'allowedUsers'), (s) => cb(s.docs.map((d) => ({ email: d.id, ...d.data() }))), onError);
}

export function setAllowedUser(email, data = {}) {
  return save(setDoc(doc(db, 'allowedUsers', email), { invitedAt: serverTimestamp(), invitedBy: me().uid, ...data }, { merge: true }));
}

export function removeAllowedUser(email) {
  return save(deleteDoc(doc(db, 'allowedUsers', email)));
}
