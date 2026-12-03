# 지도 캐시 Drive 아카이브 운영

지도 아카이브는 기본적으로 꺼져 있다. 활성화하면 로컬 원본 지도 캐시를 pack으로 묶고 기존 rclone 원격 저장소에 보관한다. Drive에는 원본 바이트를 담은 pack과 복구용 manifest가 저장되며, SQLite 인덱스는 로컬에 둔다. 인덱스를 잃은 경우 manifest에서 다시 만든다.

이 선택 기능은 Linux 서버용이다. API·미리 받기·아카이브 프로세스는 항목별 커널 잠금으로 쓰기와 삭제를 조정하며, 프로세스가 비정상 종료돼도 잠금은 해제된다. 다른 운영체제에서는 아카이브를 끈 상태의 기존 디스크 캐시를 사용할 수 있다.

## 설정

비공개 설정의 `mapArchive`에 다음 값을 지정한다. 경로와 원격 이름은 예시이며, 디렉터리는 저장소 밖의 절대 경로여야 한다.

```json
{
  "mapArchive": {
    "enabled": true,
    "remote": "gdrive:Waytrace-map-cache-v1",
    "rclonePath": "rclone",
    "httpOrigin": "http://127.0.0.1:5208",
    "directory": "/var/lib/waytrace/map-archive",
    "packBytes": 134217728,
    "maxStagingBytes": 536870912,
    "minFreeBytes": 16106127360
  }
}
```

기존 `gdrive` rclone 인증을 사용한다. 새 로그인이나 인증 설정 변경은 필요하지 않다. 서비스를 실행하는 계정이 기존 rclone 설정을 읽을 수 있어야 한다. 인증정보, 비공개 설정, 로컬 SQLite DB와 아카이브 작업 파일은 Git 저장소 밖에 둔다.

## 운영 및 복구

다음 서비스와 명령으로 아카이브를 운영한다.

- `waytrace-archive.service`: pack 생성과 업로드 작업.
- `waytrace-archive-http.service`: loopback에서 읽기 전용 rclone HTTP 제공.
- `node server/archive-worker.mjs status`: 작업 및 아카이브 상태 확인.
- `node server/archive-worker.mjs run`: 아카이브 작업 실행.
- `node server/archive-worker.mjs serve`: 로컬 읽기 전용 HTTP 제공.
- `node server/archive-worker.mjs restore-index`: manifest를 이용해 로컬 인덱스 복구.

읽기는 로컬 HTTP 서버를 통해 필요한 구간만 가져온다. 응답의 HTTP 206과 요청 범위를 확인하고, 복원한 레코드는 체크섬을 검증한다. 업로드는 원격 크기와 MD5를 확인한다. 검증되지 않은 항목은 로컬 캐시에서 정리하지 않는다.

원본 이미지가 같더라도 유효기간이나 캐시 정책이 바뀌면 새 메타데이터까지 보관한 후 정리한다. `no-store`로 무효화한 항목은 복구 manifest에도 무효화 기록을 남겨 인덱스를 재구축할 때 과거 사본이 다시 활성화되지 않게 한다. 복구에는 Drive에 업로드 검증까지 끝난 변경이 반영된다.

평상시에는 자료를 모아 `packBytes` 크기에 가까운 묶음으로 올린다. 자료가 적어도 약 15분마다 남은 묶음을 올려 수백만 개의 작은 원격 파일이 생기는 것을 피한다. pack과 복구 manifest는 업로드 완료 후 각각 해시를 확인하고 인덱스에 반영한다.

서버 캐시 한도는 `mapTileCache.maxBytes`와 `vworld.cache.maxBytes`의 합계로 정한다. 예를 들어 18GiB·42GiB로 합계 60GiB를 사용할 수 있다. 아카이브는 검증된 오래된 사본을 각 한도의 약 80%까지 정리해 새 자료를 받을 자리를 만들며, 업로드에 실패한 자료는 남긴다. 원본의 유효기간과 재확인 정책을 유지하므로 오래된 자료는 공급자에 변경 여부를 확인할 수 있다.

디스크 여유 공간이 `minFreeBytes` 아래로 내려가면 이미 검증한 로컬 사본을 더 정리한다. 이 정리는 자료를 모으는 동안이나 다운로드를 일시 중지한 동안에도 실행한다.

### 남겨 둔 15GiB 중 10GiB를 순환 작업 공간으로 쓰기

기존 지도 캐시 한도와 별도로 임시 묶음 공간을 최대 10GiB까지 허용하고, 최소 5GiB를 남기려면 비공개 설정에 다음 값을 적용한다. 기존 설정의 다른 필드는 유지한다.

```json
{
  "mapArchive": { "maxStagingBytes": 10737418240, "minFreeBytes": 5368709120 },
  "koreaPrecache": { "minFreeBytes": 5368709120 },
  "minecraftExport": { "minFreeBytes": 5368709120 }
}
```

`maxStagingBytes`는 임시 파일의 상한이며, 10GiB가 가득 찰 때까지 업로드를 미루는 설정은 아니다. 기본 128MiB 묶음을 계속 올리고 원본과 manifest의 검증이 끝난 임시 파일부터 비운다. 기존 로컬 지도 사본도 검증된 버전만 캐시 한도에 맞춰 정리하므로 같은 공간을 반복 사용할 수 있다. 업로드 실패 시 해당 사본을 남기며, 공간이 부족하면 새 수집을 대기시킨다. 설정 변경 후 아카이브·전국 수집·Minecraft 작업 서비스를 재시작한다.

Linux에서는 서비스 파일의 설치 경로와 Node 경로를 맞춘 뒤 `systemctl --user link "$PWD/server/waytrace-archive-http.service" "$PWD/server/waytrace-archive.service"`와 `systemctl --user enable --now waytrace-archive-http.service waytrace-archive.service`로 시작한다. 기존 API와 전국 미리 받기 서비스도 새 설정으로 재시작한다. `GET /api/map/archive/status`는 로그인 후 상태를 확인하는 API다.

복구가 필요하면 아카이브 워커를 멈추고 읽기 전용 HTTP 서비스가 켜진 상태에서 `restore-index`를 실행한다. 작은 manifest를 하나씩 받아 인덱스를 재구축하므로 전체 원본이나 수GB의 manifest를 로컬에 먼저 내려받지 않는다. 완료 후 워커를 다시 시작한다. Drive의 pack과 manifest를 임의로 삭제하거나 수정하면 복구가 불가능할 수 있다.
