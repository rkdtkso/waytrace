# API와 외부 의존성

한국 SOCKS5 연결이 필요한 서버에서는 비공개 설정의 `vworld.proxyUrl`에 `socks5h://127.0.0.1:1080` 같은 주소를 지정합니다. 위성·3D·검색이 같은 프록시를 사용하며 `sourceAddress`보다 우선합니다. 도메인 조회도 터널에서 처리하고, 프록시 장애 시 직접 연결로 우회하지 않습니다. 프록시가 필요 없으면 빈 문자열로 둡니다. 인증정보가 포함된 프록시 주소도 공개 저장소나 로그에 넣지 마세요.

설치와 첫 비밀번호 설정은 [README](../README.md)의 `npm run setup` 안내를 따르세요. Node.js 22.13 이상을 사용합니다. 아래는 각 기능에 필요한 설정과 현재 서버 API의 요약입니다. 키 없이도 일반 지도와 타임라인을 사용할 수 있으며, 외부 서비스에 위치나 검색어가 전달되는 기능은 선택해서 사용하세요.

## 설정과 공급자

서버 설정은 `WAYTRACE_CONFIG`로 지정한 JSON 파일을 읽습니다. 지정하지 않으면 사용자 설정 디렉터리의 `waytrace/server.json`을 사용합니다. 설정 파일, 데이터베이스, 가져온 파일, 캐시, API 키와 로그인 정보는 공개 저장소 밖에 보관하세요. `origin`은 실제 브라우저 접속 출처와 정확히 일치해야 합니다. 외부 접속 출처는 HTTPS여야 합니다. `databasePath`는 타임라인 DB, `host`와 `port`는 서버의 수신 주소와 포트입니다. `npm run setup`은 비밀번호 원문 대신 `auth.passwordHash`를 생성합니다. 예시 파일의 자리표시는 유효한 해시가 아닙니다. 기존 Dayline 인증을 쓸 때는 `auth.passwordHash` 대신 `daylineDbPath`와 `daylineUserId`를 설정합니다.

| 기능 | 필요 여부와 설정 |
| --- | --- |
| 일반 지도 | 외부 키 불필요. 브라우저에서 CARTO 스타일과 OpenStreetMap 데이터를 사용합니다. 출처 표시와 각 공급자의 이용 조건을 확인하세요. |
| VWorld 실사 3D·위성·장소 검색 | 선택 기능. 본인 [VWorld](https://www.vworld.kr/) 인증키를 `vworld.apiKey`에 넣고 `vworld.enabled`를 켭니다. 장소 검색과 위성은 각각 `vworld.search`, `vworld.imagery`도 `true`여야 합니다. 등록한 도메인과 `origin`을 확인하세요. `vworld.sourceAddress`는 필요한 경우에만 서버의 유효한 로컬 송신 주소로 설정합니다. `vworld.preload`, `vworld.cache.directory`, `vworld.cache.maxBytes`, `vworld.cache.memoryLimit`은 선택 사항입니다. 현재 웹 위성 화면은 VWorld를 요구하며 제공 범위 밖에서는 영상이 없을 수 있습니다. |
| TAGO·코레일 | 선택 기능. [공공데이터포털 버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) 등 필요한 서비스별 활용신청 후 본인 인증키를 `tagoKey`에 넣습니다. 버스 위치·도착, 정류장, 열차 등은 각각 해당 서비스의 승인이 필요할 수 있습니다. 서버의 코레일 조회도 같은 `tagoKey`를 사용합니다. |
| OpenSky | 선택 기능. 항공 정보 조회에 본인 OAuth 클라이언트의 `opensky.clientId`, `opensky.clientSecret`이 필요합니다. [OpenSky API 문서](https://opensky-network.org/apidoc/rest.html)에서 발급과 조회 제한을 확인하세요. |
| Codex | 선택 기능. 버스·철도 구간 등 AI 검토에 서버에 설치된 Codex와 해당 실행 계정의 로컬 로그인이 필요합니다. `codex.binPath`, `codex.homePath`, 필요시 `codex.model`을 자신의 환경에 맞게 지정하거나 `codex: false`로 끕니다. 로그인 상태와 모델 접근 권한에 따라 동작합니다. |
| 지형 | 기본 지형은 Mapterhorn, 고도 타일은 Terrarium을 사용하며 별도 키가 필요 없습니다. 선택적으로 한국 지면 보정용 `groundTerrain.enabled`, `groundTerrain.directory`, `groundTerrain.pythonPath`를 설정할 수 있습니다. [FABDEM V1-2](https://research-information.bris.ac.uk/en/datasets/fabdem-v1-2/)는 CC BY-NC-SA 4.0으로 비상업적 사용에 한정되며 출처 표시와 동일조건 변경허락이 필요합니다. 준비 방법은 [지형 안내](../server/terrain/README.md)를 보세요. |
| Google 타임라인 | 사용자가 직접 내보낸 자신의 데이터를 가져오는 기능입니다. Google API 키나 서버의 Google 계정 연결은 필요하지 않습니다. 원본과 DB에는 민감한 위치 기록이 포함됩니다. |

서버의 `mapTileCache.directory`, `mapTileCache.maxBytes`, `mapTileCache.memoryLimit`, `mapTileCache.preload`, `mapTileCache.esriEnabled`는 타일 캐시와 Esri 사용 여부를 조절합니다. `koreaPrecache.enabled`, `koreaPrecache.directory`, `koreaPrecache.minFreeBytes`는 선택적 사전 캐시 설정입니다. `enrichment: false`는 자동 보강을 끄며 초기 설정도 꺼진 상태입니다. `usedRailLines`는 철도 검토에 사용되는 노선 목록입니다. 캐시나 사전 다운로드 기능의 존재가 공급자의 무제한 저장·대량 다운로드 허가를 뜻하지는 않습니다. 공급자별 최신 사용량, 출처 표시, 저장 및 재배포 조건을 확인하세요.

자동 보강은 외부 Nominatim 역지오코딩, OSM 기반 도로 경로와 BRouter 철도 경로를 사용할 수 있습니다. [Nominatim 사용 정책](https://operations.osmfoundation.org/policies/nominatim/)은 공개 서버에 전체 앱 기준 초당 최대 1회, 식별 가능한 User-Agent 또는 Referer와 출처 표시를 요구하고 반복·대량 조회를 제한합니다. 개인 위치 데이터 전송과 정책 적합성을 확인하고 필요하면 자동 보강을 끄세요. 지도 타일 요청 역시 보는 영역을 공급자에게 노출할 수 있습니다.

웹은 서버를 통해 키를 사용하지만 iOS 클라이언트는 TAGO·코레일과 OpenSky에 직접 접속하며 각 기기 설정의 키를 Keychain에 저장합니다. 서버 키를 설정했다고 iOS 키가 자동 설정되지는 않습니다.

## 공공데이터포털 활용신청 체크리스트

원하는 기능에 해당하는 서비스를 각각 [공공데이터포털](https://www.data.go.kr/)에서 활용신청하고 승인 상태와 호출 한도를 확인하세요. 하나의 서비스 승인만으로 다른 서비스가 모두 열리지는 않습니다. 아래는 서버가 허용하는 서비스와 iOS 직접 호출 기준이며, 허용된 작업이 모두 현재 화면에서 사용되는 것은 아닙니다.

| 필요한 기능 | 신청할 서비스와 실제 식별자 |
| --- | --- |
| 버스 노선·경유 정류장 검색 및 추정 | [TAGO 버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) — `BusRouteInfoInqireService` |
| 실시간 버스 위치 | [TAGO 버스위치정보](https://www.data.go.kr/data/15098533/openapi.do) — `BusLcInfoInqireService`; 노선 검색에는 위 버스노선정보도 필요 |
| 정류소별 버스 도착 예정 | [TAGO 버스도착정보](https://www.data.go.kr/data/15098530/openapi.do) — `ArvlInfoInqireService` |
| iOS 주변 정류소·경유 노선 조회 | [TAGO 버스정류소정보](https://www.data.go.kr/data/15098534/openapi.do) — `BusSttnInfoInqireService`; iOS 버스 구간 보강에는 버스노선정보도 필요. 서버 프록시 허용 목록에는 이 서비스가 없습니다. |
| 열차 출발·도착 시간표 | [TAGO 열차정보](https://www.data.go.kr/data/15098552/openapi.do) — `TrainInfo` |
| 지하철역·시간표·출구 정보 | [TAGO 지하철정보](https://www.data.go.kr/data/15098554/openapi.do) — `SubwayInfo` |
| 국내선 운항 정보 | [TAGO 국내항공운항정보](https://www.data.go.kr/data/15098526/openapi.do) — `DmstcFlightNvgInfo` |
| 고속버스 터미널·운행 정보 | [TAGO 고속버스정보](https://www.data.go.kr/data/15098522/openapi.do) — `ExpBusInfo` |
| 날짜 기준 버스 데이터 조회 | [버스노선](https://www.data.go.kr/data/15142030/openapi.do) — `BusRoute/getBusRoute`; [버스노선별 경유정류장](https://www.data.go.kr/data/15142031/openapi.do) — `BusRoutespecificStopInformation/getBusRoutespecificStopInformation`; 정류장 데이터는 포털에서 **국토교통부 버스정류장**을 검색하고 `BusStop/getBusStop`인지 확인. 필요한 항목별로 신청 |
| 코레일 운행 계획·운행 기록 조회 및 iOS 열차 구간 보강 | [한국철도공사 열차운행정보](https://www.data.go.kr/data/15125762/openapi.do) — `travelerTrainRunPlan2`, `travelerTrainRunInfo2`; iOS 연결 확인은 `codes2`도 직접 호출. TAGO 열차정보와 별도 서비스이며 제공 기간을 확인 |

서버의 `tagoKey`에는 포털의 일반 인증키 **Decoding** 값을 그대로 넣으세요. 서버가 `URLSearchParams`로 쿼리를 인코딩하므로 이미 인코딩된 값을 넣으면 `%`가 다시 인코딩되어 인증이 실패할 수 있습니다. 웹의 직접 호출 코드는 인코딩된 키를 한 번 디코딩하고, iOS도 입력을 정리한 뒤 퍼센트 인코딩합니다. 키는 URL이나 로그에 공유하지 마세요. 승인 후에도 오류가 나면 서비스별 승인, 키 형태, 호출 한도와 제공 지역·기간을 확인하세요.

## 서버 REST API

로그인 요청을 제외한 아래 경로는 세션 인증이 필요합니다. 실제 요청 필드와 허용 작업은 서버 및 클라이언트 구현을 기준으로 하세요.

| 목적 | 메서드와 경로 |
| --- | --- |
| 세션 | `POST /api/session`에 JSON `password`로 로그인, `GET /api/session`으로 상태·공급자·타임라인 확인, `DELETE /api/session`으로 로그아웃 |
| 기록 | `GET /api/timeline`, `GET /api/timeline/revision`, `POST /api/timeline`으로 가져오기·수정 등 작업, `GET /api/timeline/source`로 저장된 원본 다운로드 |
| 보강 | `GET /api/enrichment`, `POST /api/enrichment/run`, `POST /api/enrichment/stop` |
| 지도 | `GET /api/map/vworld/config`, `GET /api/map/search?q=…`, `GET /api/map/vworld/tilesets`, `GET` 또는 `HEAD /api/map/vworld/tiles/{path}`, `GET` 또는 `HEAD /api/map/tiles/{provider}/{z}/{x}/{y}`, `POST /api/map/preload`. 타일 공급자는 `imagery`, `vworld`, `elevation`, `terrain`, `ground`입니다. |
| 경로·검토 | `POST /api/route`, `POST /api/bus-routes/review`, `POST /api/rail-routes/review`, `POST /api/providers/codex/check` |
| 교통 | `GET /api/tago/{service}/{operation}`, `GET /api/korail/{operation}`. 서버에 허용된 작업과 매개변수만 사용할 수 있으며 클라이언트가 `serviceKey`를 지정하지 않습니다. |
| 항공 | `POST /api/providers/opensky/check`, `GET /api/opensky/{path}`. 허용 경로는 `flights/all`, `flights/arrival`, `flights/departure`, `flights/aircraft`, `tracks/all`, `states/all`입니다. |

세션 쿠키는 HttpOnly, SameSite=Strict이며 기본적으로 Secure입니다. 초기 설정은 로컬 HTTP 출처에 `secureCookies: false`, HTTPS 출처에 `true`를 지정합니다. HTTPS 배포로 바꿀 때 `origin`과 함께 `secureCookies`도 `true`로 바꾸세요. HTTPS에서 `false`는 설정 검증에 실패합니다. GET·HEAD를 제외한 요청에는 설정된 `origin`과 일치하는 `Origin` 헤더가 필요하고, JSON 본문은 `Content-Type: application/json`과 최대 25 MiB 제한이 적용됩니다. 오류는 보통 JSON `{ "error": "…" }`로 반환됩니다. `401`은 인증 실패, `403`은 출처 불일치, `409`는 기록 충돌, `429`는 요청 제한, `502`는 공급자 오류, `503`은 기능 미설정 또는 서비스 실패를 뜻할 수 있습니다. 로그인 실패가 반복되면 일시 제한됩니다.
