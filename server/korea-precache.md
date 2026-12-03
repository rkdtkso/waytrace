# 한국 위성지도·실사 3D 미리 받기

`precache-korea.mjs`는 사용자가 지도를 이동하지 않아도 한국의 위성 타일과 공급자가 제공하는 실사 3D 파일을 기존 캐시에 준비한다. 일반 지도(CARTO/OSM)는 대상이 아니다. Esri는 사용하지 않는다. 원본 사진·모델을 재압축하거나 지도 표시 해상도를 낮추지 않는다.

위성사진은 한국 육지·섬과 작은 해안 여유 범위를 배율 6부터 19까지 넓은 배율 순서로 탐색한다. 12까지는 국내 지면 타일도 함께 준비한다. 다운로드 범위를 정하는 경계는 [Natural Earth의 공개 데이터](https://www.naturalearthdata.com/about/terms-of-use/)에서 South Korea만 추출한 `data/korea-preload-boundary.geojson`이다. 지도에 표시하는 국경이나 위성사진을 이 데이터로 바꾸지 않는다.

3D는 한국과 겹치는 카탈로그 항목에서 공급자 상대 경로만 탐색한다. 메타데이터와 모델을 번갈아 처리하고 같은 단계에서는 서울을 먼저 처리한다. 모델은 간략 단계부터 더 상세한 단계로 준비한다. 공급자에게 없는 지역·건물은 생성하지 않는다. 외부 사이트 링크나 중복 경로는 따라가지 않는다.

## 운영 설정

기존 비공개 서버 설정에 다음 항목을 추가한다. 인증키와 연결 설정은 기존 `vworld` 항목을 사용한다.

```json
{
  "koreaPrecache": {
    "enabled": true,
    "minFreeBytes": 16106127360,
    "satelliteConcurrency": 3,
    "modelConcurrency": 3,
    "requestDelayMs": 0
  }
}
```

`directory`를 생략하면 기록 DB 옆 `korea-precache/`를 사용한다. `mapTileCache.maxBytes`와 `vworld.cache.maxBytes`가 캐시의 예산이다. 예를 들어 각각 15GiB와 35GiB로 설정하면 합계 50GiB다. 새 설치의 기본 예산은 각각 512MiB이므로 필요에 맞게 조정한다. 백그라운드는 각 예산의 약 95%에서 쉬어 실제 화면 요청을 위한 공간을 남긴다. 디스크 여유가 15GiB 미만이어도 쉰다. 따라서 모든 지역의 최고 상세 단계가 50GiB 안에 들어간다고 보장하지 않는다. 준비하지 못한 상세 자료는 화면에서 원본 품질로 요청한다.

위 설정은 위성·3D를 각각 최대 3건씩 병렬로 준비한다. 동시 요청 필드를 생략하면 기존처럼 각각 1건이며 요청 간 150ms를 쉰다. 각 종류는 1~4건, 합계는 최대 6건이다. `requestDelayMs: 0`은 인위적인 대기를 없앤다. 원본 해상도와 상세 단계는 바뀌지 않는다. API가 인증된 지도 요청을 받은 뒤 15초 동안은 새 백그라운드 요청을 쉬며, 네트워크 오류는 해당 종류만 30초 뒤 다시 시도한다. 다른 종류는 계속 진행한다. 병렬 위성 요청은 순서대로 성공한 지점까지만 체크포인트를 옮겨 중간 실패 타일을 건너뛰지 않는다. 한국 연결이 없으면 다른 나라 IP로 우회하지 않는다. 원본의 캐시 정책과 기존 캐시 만료·재확인 처리를 따른다. 이 작업은 자료의 영구 보관 허용이나 완전한 오프라인 복제를 의미하지 않는다.

전국 작업은 API와 분리된 프로세스로 실행한다. `progress.db`에는 위성 타일 위치, 발견한 공개 모델 경로, 완료·재시도 상태를 저장한다. 타임라인 데이터베이스나 로그인 세션은 열지 않는다. 중단 중인 모델 작업은 다시 시작하면 대기 상태로 복원한다. 캐시 파일과 진행 상태는 저장소 밖에 두고 사용자만 읽을 수 있게 보관한다.

## 시작·확인

SOCKS5 연결을 사용하는 환경은 비공개 설정의 `vworld.proxyUrl`에 `socks5h://127.0.0.1:1080` 같은 주소를 지정한다. 이 모드는 기존 `sourceAddress`의 로컬 인터페이스를 기다리지 않고 터널로 요청한다. 실제 프록시 연결 실패는 `network-wait`와 재시도로 처리하며 직접 접속으로 전환하지 않는다. 프록시 없이 로컬 송신 주소를 지정하는 기존 방식도 유지한다.

API를 재시작해 화면 요청 우선 신호를 켠 뒤 다음 사용자 서비스를 설치한다. 서비스의 `flock`은 같은 작업이 두 번 실행되는 것을 방지한다. CPU 1코어 한도, 메모리 1GiB, 낮은 CPU·디스크 우선순위로 실행한다.

```sh
systemctl --user link "$PWD/server/waytrace-precache.service"
systemctl --user daemon-reload
systemctl --user enable --now waytrace-precache.service
node server/precache-korea.mjs status
```

상태 파일은 `status.json`이다. `lanes`는 실행·화면 우선 대기·연결 대기·용량 대기를 구분하고, `queue`는 3D 작업의 완료·대기를, `cursor`는 위성 준비 배율을 나타낸다. `counters`의 요청 성공 수에는 기존 캐시 재사용도 포함되므로 새로 저장한 파일 수와 같지 않다. `cacheBytes`는 주기적으로 다시 읽는 디스크 사용량이며 준비 직후에는 추정 증가량을 포함한다.

```sh
systemctl --user stop waytrace-precache.service
systemctl --user start waytrace-precache.service
```

중지·재시작 시 진행 상태와 캐시는 유지한다. API와 웹의 배포 파일은 바꾸지 않는다.
