import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInKorea, platformOf, directionsTarget } from '../js/lib/directions.js';

const HYEOPJAE = { name: '협재해수욕장', lat: 33.394, lng: 126.2396 };
const AIRPORT = { name: '제주공항, 렌터카/반납', lat: 33.507, lng: 126.493 };
const OSAKA = { name: '오사카성', lat: 34.6873, lng: 135.5262, placeId: 'O1' };
const KIX = { name: '간사이 공항', lat: 34.4347, lng: 135.244 };

test('isInKorea: 제주·울릉도·서울은 국내, 가까운 일본(쓰시마·후쿠오카)과 좌표 없는 곳은 아니다', () => {
  for (const p of [HYEOPJAE, { lat: 37.4845, lng: 130.9057 }, { lat: 37.55, lng: 126.99 }, { lat: 35.1, lng: 129.04 }, { lat: 34.73, lng: 128.69 }]) assert.equal(isInKorea(p), true, JSON.stringify(p));
  for (const p of [{ lat: 34.2, lng: 129.29 }, { lat: 34.65, lng: 129.47 }, { lat: 33.59, lng: 130.4 }, { lat: 33.95, lng: 130.94 }, { lat: 33.2, lng: 129.07 }, OSAKA, { lat: 25.03, lng: 121.56 }, { lat: null, lng: null }, null]) assert.equal(isInKorea(p), false, JSON.stringify(p));
});

test('platformOf: 앱 · 안드로이드 웹 · 아이폰/아이패드 · PC 를 가린다', () => {
  assert.equal(platformOf({ native: true, ua: 'Mozilla/5.0 (Linux; Android 15)' }), 'app');
  assert.equal(platformOf({ ua: 'Mozilla/5.0 (Linux; Android 15; SM-S928N)' }), 'android');
  assert.equal(platformOf({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' }), 'ios');
  assert.equal(platformOf({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touchPoints: 5 }), 'ios'); // 아이패드는 맥이라고 말한다
  assert.equal(platformOf({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touchPoints: 0 }), 'desktop');
  assert.equal(platformOf({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', touchPoints: 10 }), 'desktop');
});

test('directionsTarget: 국내에서 멀면 네이버 지도 자동차 길찾기 (앱·아이폰은 nmap://, 이름은 인코딩)', () => {
  const t = directionsTarget({ from: HYEOPJAE, to: AIRPORT, platform: 'app' });
  assert.equal(t.provider, 'naver');
  assert.equal(t.href, 'nmap://route/car?slat=33.394&slng=126.2396&sname=%ED%98%91%EC%9E%AC%ED%95%B4%EC%88%98%EC%9A%95%EC%9E%A5'
    + '&dlat=33.507&dlng=126.493&dname=%EC%A0%9C%EC%A3%BC%EA%B3%B5%ED%95%AD%2C%20%EB%A0%8C%ED%84%B0%EC%B9%B4%2F%EB%B0%98%EB%82%A9&appname=io.github.y1kk3love.travellog');
  assert.equal(t.newTab, false); // 새 탭으로 열면 빈 탭이 남는다
  assert.match(t.store, /play\.google\.com.*com\.nhn\.android\.nmap/);
  const ios = directionsTarget({ from: HYEOPJAE, to: AIRPORT, platform: 'ios' });
  assert.match(ios.href, /^nmap:\/\/route\/car\?.*&appname=https%3A%2F%2Fy1kk3love\.github\.io%2FTravel-Log%2F$/);
  assert.match(ios.store, /apps\.apple\.com.*311867728/);
});

test('directionsTarget: 국내에서 3km 이하는 도보, 출발지를 비우면 지금 있는 곳에서 자동차로', () => {
  const near = { name: '금능해수욕장', lat: 33.39, lng: 126.235 };
  assert.match(directionsTarget({ from: HYEOPJAE, to: near, platform: 'app' }).href, /^nmap:\/\/route\/walk\?/);
  const here = directionsTarget({ to: HYEOPJAE, platform: 'app' }).href;
  assert.match(here, /^nmap:\/\/route\/car\?dlat=33\.394&dlng=126\.2396&/);
  assert.ok(!/slat|slng|sname/.test(here), '출발지를 빼면 네이버 지도가 현재 위치를 쓴다');
});

test('directionsTarget: 안드로이드 웹은 intent 주소 (앱이 없으면 플레이 스토어로 넘어간다)', () => {
  const t = directionsTarget({ to: HYEOPJAE, platform: 'android' });
  assert.match(t.href, /^intent:\/\/route\/car\?dlat=33\.394&.*#Intent;scheme=nmap;action=android\.intent\.action\.VIEW;category=android\.intent\.category\.BROWSABLE;package=com\.nhn\.android\.nmap;end$/);
  assert.equal(t.newTab, false);
  assert.equal(t.store, null);
});

test('directionsTarget: PC 는 네이버 지도 웹 (좌표는 네이버가 쓰는 EPSG:3857 미터)', () => {
  const t = directionsTarget({ from: HYEOPJAE, to: AIRPORT, platform: 'desktop' });
  const m = t.href.match(/^https:\/\/map\.naver\.com\/p\/directions\/([\d.]+),([\d.]+),([^,/]+),,\/([\d.]+),([\d.]+),([^,/]+),,\/-\/car$/);
  assert.ok(m, t.href); // 이름 속 쉼표·빗금이 자리를 깨지 않는다
  assert.ok(Math.abs(Number(m[1]) - 14052928) < 5 && Math.abs(Number(m[2]) - 3947718) < 5, `${m[1]},${m[2]}`);
  assert.equal(decodeURIComponent(m[6]), '제주공항, 렌터카/반납');
  assert.equal(t.newTab, true);
  assert.match(directionsTarget({ to: AIRPORT, platform: 'desktop' }).href, /\/p\/directions\/-\/[\d.]+,[\d.]+,[^,/]+,,\/-\/car$/);
});

test('directionsTarget: 해외는 지금처럼 구글 지도 (3km 이하 도보, 그 밖은 대중교통). 한쪽만 국내여도 구글', () => {
  const t = directionsTarget({ from: KIX, to: OSAKA, platform: 'app' });
  assert.equal(t.provider, 'google');
  assert.match(t.href, /^https:\/\/www\.google\.com\/maps\/dir\/\?.*travelmode=transit/);
  assert.match(t.href, /destination_place_id=O1/);
  assert.equal(t.newTab, true);
  assert.match(directionsTarget({ from: OSAKA, to: { lat: 34.69, lng: 135.52 }, platform: 'ios' }).href, /travelmode=walking/);
  assert.equal(directionsTarget({ from: KIX, to: HYEOPJAE, platform: 'desktop' }).provider, 'google');
});
