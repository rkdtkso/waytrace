# 전국 지도 → Minecraft Java

전국 위성사진·3D 모델 미리 받기가 완료되고 Drive 아카이브의 대기·미검증 자료가 없어지면 자동으로 변환하는 선택 기능이다. 지도 웹 화면과 별도 프로세스로 실행하며 기본 설정은 꺼져 있다.

Java **1.20.1 형식**의 실제 Anvil 월드를 만든다. 좌표계는 EPSG:5179이고 **1블록 = 투영 좌표 1m**, X는 동쪽, Z는 남쪽이다. 서울시청은 약 X=-46099, Z=47968이며, Y는 해발고도+64다. 높은 산을 축소하지 않도록 높이 −64~2031을 지원하는 데이터팩을 함께 넣는다. 다른 Java 버전으로 옮길 때는 월드를 복사한 뒤 호환성을 확인한다.

실제 3D Tiles 계층에서 상세 모델을 선택하고 b3dm의 메시·Draco·외벽 텍스처를 블록으로 바꾼다. 외벽 색과 위성사진의 지면 색은 가까운 Minecraft 블록 색으로 변환한다. 자료에 없는 건물이나 창문을 만들어 넣지 않는다. 공급자가 없다고 응답한 모델은 추가하지 않고, 위성사진·지형의 유효한 자료가 없는 칸은 돌로 둔다. 다운로드 실패나 지원하지 않는 형식은 누락으로 처리하지 않고 중단 후 재시도한다.

## 차도·인도·차선

`minecraftExport.roads.enabled: true`를 켜면 [Geofabrik 한국 OSM 추출본](https://download.geofabrik.de/asia/south-korea.html)을 한 번 받아 체크섬을 검증하고 로컬 공간 색인을 만든다. 지역마다 공개 API를 호출하지 않는다. 준비한 원본 PBF·임시 노드 위치 파일은 색인 완료 후 정리한다. Python 환경에 `python -m pip install -r server/minecraft-roads-requirements.txt`로 추가 의존성을 설치하며 `curl`도 필요하다. 원본 다운로드·색인은 최소 디스크 여유 외에 4GiB 이상의 임시 공간을 요구한다.

차도는 어두운 콘크리트, 보도는 밝은 석재, 차선·횡단보도는 흰색, 양방향 중앙선은 노란색으로 구분한다. `width`, `lanes`, `lanes:forward`, `oneway`, `sidewalk`와 별도로 매핑한 보행로를 사용한다. 차선 표시가 없다는 태그는 존중하고, 별도 보행로로 매핑한 인도는 중복 생성하지 않는다. 교차로 내부의 차선은 지우며 점선의 간격은 전역 거리 기준이라 지역 파일 경계에서도 이어진다.

OSM에 폭·차선 수가 없는 도로는 도로 분류에 따른 기본값을 추정한다. 인도 태그나 인도 선형이 없는 곳에 인도를 임의로 추가하지 않는다. 1m 격자이므로 실제 수십 cm 차선의 폭은 과장·단순화된다. 고가도로·터널·높이가 다른 `layer`는 별도의 정확한 고도 없이 지상에 칠하지 않으며, 원본 3D 형상을 유지한다. 이들 구간의 추가 차선 표시는 대상이 아니다. 지면 도로를 먼저 칠한 뒤 실제 건물 모델을 올려 건물이 도로 도색으로 지워지지 않게 한다. 실내 구조는 원본 자료에 없는 한 생성하지 않는다.

출처는 **© OpenStreetMap contributors / ODbL 1.0, Geofabrik**이며, 완성본 `ROADS.txt`와 `manifest.json`에 출처·자료 날짜·체크섬·추정 방식도 함께 남긴다. 도로 자료 준비는 위성·3D 완료와 독립적으로 먼저 실행할 수 있고, 실제 월드 생성은 여전히 전국 지도 및 Drive 검증 완료 후 시작한다. 준비 전에는 `preparing-roads`, 준비가 끝나면 정상적으로 `waiting-for-maps`로 대기한다.

## 설정과 실행

Linux, Node, rclone과 기존 [Drive 아카이브](DRIVE.md)가 필요하다. Python은 [지형 처리 환경](../server/terrain/README.md)의 `rasterio`, `numpy`, `Pillow`를 사용하며 `groundTerrain.pythonPath`와 준비된 FABDEM `groundTerrain.directory`를 지정한다. Node의 Draco·KTX2 처리는 프로젝트 의존성에 포함된다.

비공개 서버 설정에 추가한다. 작업 디렉터리는 Git 저장소와 지도 아카이브 디렉터리 밖에 둔다.

```json
{
  "minecraftExport": {
    "enabled": true,
    "edition": "java",
    "remote": "gdrive:Waytrace-Minecraft-Korea-1m-v1",
    "directory": "/var/lib/waytrace/minecraft-export",
    "packCacheBytes": 1073741824,
    "regionsPerPart": 32,
    "minFreeBytes": 16106127360,
    "roads": { "enabled": true }
  }
}
```

`systemctl --user link "$PWD/server/waytrace-minecraft.service"` 후 `systemctl --user enable --now waytrace-minecraft.service`로 실행한다. 서비스 파일의 설치 경로와 Node 경로를 먼저 맞춘다. `node server/minecraft-export.mjs status` 또는 로그인한 상태의 `GET /api/map/minecraft/status`로 진행을 확인한다.

`waiting-for-maps`는 전국 캐시와 Drive 검증이 끝나기를 기다리는 정상 상태다. 컴퓨터 재부팅 뒤에도 서비스가 이어서 대기한다. 자료가 준비되면 모델 위치를 인덱싱하고 지역별 월드를 만든다. `building`, `retry-wait`, `disk-reserve`, `complete`로 진행을 기록한다. 오류 이유도 비공개 상태 파일에 남긴다.

## Drive에서 월드 받기

출력은 원본 지도 캐시와 다른 Drive 폴더에 저장한다.

- `world.tar.gz`: `level.dat`, 높이 데이터팩, 사용·출처 안내.
- `parts/part-00000001.tar.gz` 등: 지역별 `region/*.mca` 파일 묶음.
- `manifest.json`: 완료 여부와 각 파일의 크기·MD5·SHA256.

`manifest.json`의 `state`가 `complete`가 되면 기본 파일과 모든 `parts` 파일을 내려받아 **같은 폴더에** 압축을 푼다. 합쳐진 `Waytrace-Korea` 폴더를 Minecraft `saves`에 넣는다. 여러 지역 파일은 같은 좌표계를 쓰므로 하나의 월드로 합쳐진다. 처리 중인 폴더는 전국 완성본이 아니다.

전국 원본과 완성 월드 전체를 서버에 동시에 저장하지 않는다. 지도 pack 임시 캐시는 한도 내에서 재사용하고, 생성한 지역 파일은 Drive 업로드와 복구용 목록의 검증이 모두 끝난 뒤 정리한다. 작업 중단 시 마지막 체크포인트부터 재개하며 업로드에 실패한 지역은 보존한다. 최소 여유 공간 아래에서는 작업을 대기시킨다. 최종 월드 용량과 변환 시간은 실제 지형·건물 수에 따라 달라진다.

FABDEM 지형의 변환물은 **CC BY-NC-SA 4.0** 출처와 재투영·블록 변환 사실을 유지한다. 개인·비상업 사용을 기준으로 하며 지도 원본의 재배포 권한을 새로 부여하지 않는다. 원본 API 키·rclone 인증정보·계정·이동 기록은 월드에 포함하지 않는다.
