# Waytrace iOS

iOS 17 이상용 SwiftUI·MapKit·CoreLocation 앱입니다. 웹 서버와 별도로 기기 안에 기록을 저장합니다. 처음 보이는 예시는 가상의 이동이며 자신의 Google 타임라인 JSON을 가져오거나 위치 기록을 시작할 수 있습니다.

## 로컬 빌드

Mac의 Xcode와 [XcodeGen](https://github.com/yonaskolb/XcodeGen)이 필요합니다. 저장소 루트에서 다음을 실행합니다.

```sh
cd ios
xcodegen generate
open Waytrace.xcodeproj
```

Xcode에서 `Waytrace` 앱 대상과 자신의 Team·고유한 Bundle Identifier를 선택하고 서명을 설정하세요. `project.yml`은 기본적으로 서명을 끄므로 실제 iPhone 설치 시 `CODE_SIGNING_ALLOWED`·`CODE_SIGNING_REQUIRED`도 자신의 서명 설정에 맞게 바꿉니다. 이 공개 저장소에는 자동 macOS 빌드·IPA 배포 워크플로가 없습니다.

시뮬레이터 빌드만 하려면 다음을 사용합니다.

```sh
xcodebuild -project Waytrace.xcodeproj -scheme Waytrace \
  -sdk iphonesimulator -configuration Debug \
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

## API와 데이터

- Apple MapKit 지도와 CoreLocation은 별도 지도 API 키를 요구하지 않습니다. 위치 권한은 사용자가 기기에서 허용합니다.
- TAGO·코레일과 OpenSky는 기기 설정에 자신의 키·OAuth 정보를 입력하며 Keychain에 저장합니다. 웹 서버의 키가 자동으로 전달되지 않습니다.
- 개인 기록은 앱의 로컬 저장소에 보관합니다. JSON·GPX 내보내기 파일에는 민감한 위치가 포함될 수 있으므로 소스 저장소에 넣지 마세요.
- 웹의 VWorld 3D·위성 프록시와 전국 캐시 기능은 웹 서버 구현입니다. iOS 지도는 Apple MapKit을 사용합니다.

공급자별 안내는 [API 문서](../docs/API.md)를 참고하세요. 키·인증서·프로비저닝 프로파일·빌드 결과는 Git에 추가하지 않습니다.
