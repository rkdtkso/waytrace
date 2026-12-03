# Waytrace

내 이동 기록을 타임라인과 지도에서 보는 앱입니다. Google 타임라인 JSON 가져오기, 이동 수단별 상세 화면·통계, 위성지도와 실사 3D 건물, 굴절이 적용된 Liquid 화면을 제공합니다. React 웹 앱과 iOS 17 이상용 SwiftUI 소스가 들어 있습니다.

각자 서버를 설치하고 자신의 기록을 넣어 사용하는 구성입니다. **서버 하나는 비밀번호 하나와 기록 저장소 하나를 공유**합니다. 서로 다른 친구의 기록을 분리하려면 각자 설치하세요. 기존 운영 서버의 계정·API 키·위치 기록·지도 캐시는 포함하지 않습니다.

## 빠르게 시작하기

Node.js **22.13 이상**과 Git이 필요합니다.

```sh
git clone https://github.com/rkdtkso/waytrace.git
cd waytrace
npm ci
npm run setup
```

접속 주소, 로그인 비밀번호, 선택 사항인 브이월드 키를 입력합니다. 처음에는 기본 주소 `http://127.0.0.1:5173`을 그대로 사용하세요. 비밀번호는 12자 이상이며 입력 내용은 화면에 표시되지 않습니다. 비밀번호 원문 대신 무작위 salt와 scrypt 해시를 저장합니다.

설정은 **저장소 밖** `~/.config/waytrace/server.json`, 기록은 `~/.local/share/waytrace/waytrace.db`에 보관합니다. `WAYTRACE_CONFIG` 환경변수로 설정 파일 위치를, 설정 실행 시 `WAYTRACE_DATA_DIR`로 기록 저장 디렉터리를 바꿀 수 있습니다. 기존 설정이 있으면 `setup`은 덮어쓰지 않습니다.

터미널 두 개에서 다음을 각각 실행하세요.

```sh
# 터미널 1: 기록 저장과 API
npm run server
```

```sh
# 터미널 2: 웹 화면
npm run dev
```

[로컬 Waytrace](http://127.0.0.1:5173)에 접속해 설정한 비밀번호로 로그인합니다. `localhost`와 `127.0.0.1`은 서로 다른 출처이므로 설정한 주소를 그대로 사용하세요. 가져오기 화면에서 자신의 Google 타임라인 JSON을 선택하거나 가상 예시를 불러올 수 있습니다. 예시의 시각·이동·운행 정보는 실제 이용 기록이 아닙니다.

별도 Dayline 계정이나 API 키가 없어도 일반 지도와 타임라인을 사용할 수 있습니다. 새 설치에서는 AI 검토·자동 위치 보강·전국 사전 캐싱을 기본으로 끕니다.

## 필요한 API

| 기능 | 준비할 것 | 서버 설정 |
| --- | --- | --- |
| 일반 지도·타임라인·Google JSON 가져오기 | 별도 키 없음 | 기본 설정으로 실행 |
| 한국 위성사진·실사 3D·장소 검색 | 본인 [브이월드](https://www.vworld.kr/) 인증키 | `vworld.apiKey`, `enabled`, `imagery`, `search` |
| 버스·열차 공공 교통 정보 | [공공데이터포털](https://www.data.go.kr/)에서 필요한 TAGO·코레일 서비스 활용 신청 | `tagoKey` |
| 항공 정보 | 본인 [OpenSky](https://opensky-network.org/) OAuth 클라이언트 | `opensky.clientId`, `opensky.clientSecret` |
| AI 이동 수단·노선 검토 | 서버의 Codex 설치·본인 계정 로그인 | `codex.binPath`, `homePath`, `model` |
| 한국 지면 보정 | 별도 준비한 FABDEM 자료·Python 환경 | `groundTerrain` |

브이월드 키 발급 시 자신이 사용할 도메인과 필요한 3D 지도·배경지도·검색·지오코더 권한을 등록하세요. 설정 때 키를 입력하면 위성·3D·검색을 켭니다. 나중에 추가한다면 **비공개 설정 파일**의 다음 항목을 수정하고 API 서버를 다시 시작하세요. 기존 `cache` 등 다른 항목은 유지합니다.

```json
{
  "vworld": {
    "apiKey": "YOUR_OWN_VWORLD_KEY",
    "enabled": true,
    "imagery": true,
    "search": true,
    "sourceAddress": ""
  }
}
```

`sourceAddress`는 보통 빈 문자열로 둡니다. API 키를 `src/`, `public/`, `VITE_*` 변수나 브라우저 코드에 넣지 마세요. 웹에서는 서버가 키를 사용하고 브라우저에는 반환하지 않습니다. iOS는 기기 설정의 Keychain에 자신의 키를 별도로 저장합니다.

한국 SOCKS5 연결이 필요한 서버는 비공개 설정의 `vworld.proxyUrl`에 `socks5h://127.0.0.1:1080` 같은 주소를 지정합니다. 이 모드에서는 `sourceAddress` 대신 프록시를 사용하고 공급자 도메인도 터널에서 조회합니다. 연결이 끊기면 직접 접속으로 전환하지 않고 재시도를 기다립니다. 기본값은 빈 문자열이며 프록시가 필요 없는 환경에는 설정하지 않습니다.

공급자별 신청 링크·필드·사용 제한과 앱의 REST 경로는 [API 안내](docs/API.md), 전체 설정 형태는 [키 없는 설정 예시](server/config.example.json)를 참고하세요. 예시의 비밀번호 자리표시는 실행용 해시가 아니므로 첫 설정에는 `npm run setup`을 사용하세요.

## 서버에 배포하기

`npm run build`로 만든 `dist/`와 `/api/*`를 같은 HTTPS 도메인에서 제공하세요. `npm run server`도 실행해야 합니다. 아래는 Caddy 예시입니다. 도메인과 경로를 바꾸고, 설정 파일의 `origin`을 그 HTTPS 주소로, `secureCookies`를 `true`로 바꿉니다. API는 기본적으로 로컬 주소에서만 받습니다.

```caddyfile
your-domain.example {
    encode zstd gzip
    handle /api/* {
        reverse_proxy 127.0.0.1:5207
    }
    handle {
        root * /absolute/path/waytrace/dist
        try_files {path} /index.html
        file_server
    }
}
```

DB·설정·백업·캐시를 `dist/` 안에 두지 마세요. 빌드 결과를 로컬에서 확인하려면 API 서버와 `npm run preview`를 실행하세요. 공개본의 Linux 사용자 서비스 파일은 `~/waytrace` 설치를 기준으로 하며 다른 경로에서는 `WorkingDirectory`와 `ExecStart`를 수정합니다. macOS 빌드나 GitHub Actions를 자동 실행하는 워크플로는 포함하지 않습니다. iOS 빌드는 [iOS 안내](ios/README_IOS.md)를 참고하세요.

## 지도·3D와 캐시

구글 드라이브를 대용량 보관소로 사용하고 서버에는 자주 쓰는 자료만 남기는 선택 기능을 제공합니다. 원본 바이트를 묶음 파일로 올린 뒤 크기·해시를 검증하며, 로컬에 없는 자료는 필요한 부분만 받아 복원합니다. 설정과 복구 방법은 [Drive 캐시 안내](docs/DRIVE.md)를 참고하세요. 기본 설치에서는 꺼져 있으며 rclone 인증정보와 저장 인덱스는 저장소 밖에 보관합니다.

전국 캐시와 Drive 검증이 끝난 후 **1블록=1m Minecraft Java 월드**를 만들고 별도 Drive 폴더로 올리는 후속 작업도 선택할 수 있습니다. 실제 건물 메시·외벽 색을 변환하고 지역별로 저장·이어받기합니다. [Minecraft 월드 안내](docs/MINECRAFT.md)를 참고하세요.

일반 지도는 CARTO/OSM, 현재 활성 위성사진은 브이월드입니다. Esri 구현은 소스에 남겨 두되 현재 화면과 기본 설정에서는 비활성화했습니다. 실사 외벽은 공급자의 원본 모델·텍스처를 사용합니다. 최신 위성사진에서 신축 건물을 자동 생성하지 않으며 영상과 3D의 제공 범위·갱신 시점이 다릅니다.

주변 영상·지형·3D를 미리 받고 서버와 브라우저 캐시를 재사용합니다. 원본 이미지·메시·텍스처 품질을 낮추지 않습니다. 새 설치의 디스크 캐시는 지도 512MiB·3D 512MiB입니다. `mapTileCache.maxBytes`, `vworld.cache.maxBytes`로 조절하며 15GiB·35GiB는 각각 `16106127360`, `37580963840` 바이트입니다.

한국 전역 미리 받기는 별도로 켜는 선택 기능입니다. [전국 캐시 안내](server/korea-precache.md)에 진행 확인·이어받기·화면 요청 우선 처리·용량 한도를 설명했습니다. 모든 최고 상세 자료가 50GiB에 들어간다는 뜻은 아니며, 기능 자체가 공급자의 무제한 저장·재배포 허가를 뜻하지 않습니다.

한국 지면 보정용 FABDEM은 **CC BY-NC-SA 4.0** 자료로 비상업 조건이 있습니다. 자료는 포함하지 않으며 [별도 설치 안내](server/terrain/README.md)를 따르세요. 자료가 없어도 기본 앱은 실행되지만 지형 특성이 다를 수 있습니다. 지도·모델·공개 데이터와 라이브러리에는 각 원본의 이용 조건이 적용됩니다. 출처 표시는 유지하세요.

## 개발과 검증

```sh
npm run test:server
npm run test:geometry
npm run build
```

테스트는 격리된 가상 기록과 모의 API 응답을 사용하며 실제 키나 개인 기록은 필요 없습니다. 자동 보강을 켜면 좌표·검색어가 외부 지도·경로 서비스로, AI 검토를 켜면 검토할 기록이 본인의 Codex 계정을 통해 전달될 수 있습니다. [API 안내](docs/API.md)에서 공급자별 조건을 확인하세요.

## UI 개발 방향

웹 UX/UI는 기존 Dayline의 메뉴·검색·날짜 선택·모바일 탭과 테마를 참고합니다. Dark·Light·Liquid 화면을 제공하고, Liquid는 실제 지도 캔버스를 WebGL 텍스처로 사용해 굴절을 계산합니다. [Liquid Glass 엔진](https://github.com/tomagranate/liquid-glass)의 고정 버전 소스를 사용하며 [MIT 라이선스 전문](public/licenses/liquid-glass-MIT.txt)을 포함합니다.

[Felvra의 Silvae — Reforestation OS 인스타그램 영상](https://www.instagram.com/reel/DgK0rFYRklT/)을 지도 풍경·입체 데이터·광학 효과의 개발 참고 목표로 남깁니다. 화면 배치 기준은 Dayline을 유지하며 지도·실사 3D·굴절 효과를 계속 개선합니다.
