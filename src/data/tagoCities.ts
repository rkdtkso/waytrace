import type { Coordinate } from '../types/waytrace'

export interface TagoCity {
  code: string
  name: string
  /** Approximate centre as [longitude, latitude]. */
  center: Coordinate
}

/** City codes of the TAGO bus APIs with an approximate centre, used to choose which cities a ride belongs to. */
export const TAGO_CITIES: TagoCity[] = [
  { code: '12', name: '세종', center: [127.289, 36.48] },
  { code: '21', name: '부산', center: [129.075, 35.18] },
  { code: '22', name: '대구', center: [128.601, 35.872] },
  { code: '23', name: '인천', center: [126.705, 37.456] },
  { code: '24', name: '광주', center: [126.851, 35.16] },
  { code: '25', name: '대전', center: [127.385, 36.35] },
  { code: '26', name: '울산', center: [129.311, 35.538] },
  { code: '39', name: '제주', center: [126.531, 33.499] },
  { code: '31010', name: '수원', center: [127.029, 37.263] },
  { code: '31020', name: '성남', center: [127.127, 37.42] },
  { code: '31030', name: '의정부', center: [127.034, 37.738] },
  { code: '31040', name: '안양', center: [126.957, 37.394] },
  { code: '31050', name: '부천', center: [126.766, 37.504] },
  { code: '31060', name: '광명', center: [126.865, 37.478] },
  { code: '31070', name: '평택', center: [127.113, 36.992] },
  { code: '31080', name: '동두천', center: [127.061, 37.904] },
  { code: '31090', name: '안산', center: [126.831, 37.322] },
  { code: '31100', name: '고양', center: [126.832, 37.658] },
  { code: '31110', name: '과천', center: [126.988, 37.429] },
  { code: '31120', name: '구리', center: [127.13, 37.594] },
  { code: '31130', name: '남양주', center: [127.216, 37.636] },
  { code: '31140', name: '오산', center: [127.077, 37.15] },
  { code: '31150', name: '시흥', center: [126.803, 37.38] },
  { code: '31160', name: '군포', center: [126.935, 37.362] },
  { code: '31170', name: '의왕', center: [126.968, 37.345] },
  { code: '31180', name: '하남', center: [127.215, 37.539] },
  { code: '31190', name: '용인', center: [127.178, 37.241] },
  { code: '31200', name: '파주', center: [126.78, 37.76] },
  { code: '31210', name: '이천', center: [127.435, 37.272] },
  { code: '31220', name: '안성', center: [127.28, 37.008] },
  { code: '31230', name: '김포', center: [126.716, 37.615] },
  { code: '31240', name: '화성', center: [126.831, 37.199] },
  { code: '31250', name: '광주(경기)', center: [127.255, 37.429] },
  { code: '31260', name: '양주', center: [127.046, 37.785] },
  { code: '31270', name: '포천', center: [127.2, 37.895] },
  { code: '31320', name: '여주', center: [127.637, 37.298] },
  { code: '31350', name: '연천', center: [127.075, 38.096] },
  { code: '31370', name: '가평', center: [127.51, 37.831] },
  { code: '31380', name: '양평', center: [127.488, 37.491] },
  { code: '32010', name: '춘천', center: [127.73, 37.881] },
  { code: '32020', name: '원주', center: [127.92, 37.342] },
  { code: '32050', name: '태백', center: [128.986, 37.164] },
  { code: '32310', name: '홍천', center: [127.888, 37.697] },
  { code: '32360', name: '철원', center: [127.313, 38.147] },
  { code: '32410', name: '양양', center: [128.619, 38.075] },
  { code: '33010', name: '청주', center: [127.489, 36.642] },
  { code: '33020', name: '충주', center: [127.926, 36.991] },
  { code: '33030', name: '제천', center: [128.191, 37.132] },
  { code: '33320', name: '보은', center: [127.729, 36.489] },
  { code: '33330', name: '옥천', center: [127.571, 36.306] },
  { code: '33340', name: '영동', center: [127.783, 36.175] },
  { code: '33350', name: '진천', center: [127.436, 36.855] },
  { code: '33360', name: '괴산', center: [127.787, 36.815] },
  { code: '33370', name: '음성', center: [127.69, 36.94] },
  { code: '33380', name: '단양', center: [128.366, 36.985] },
  { code: '34010', name: '천안', center: [127.114, 36.815] },
  { code: '34020', name: '공주', center: [127.119, 36.446] },
  { code: '34030', name: '보령', center: [126.613, 36.333] },
  { code: '34040', name: '아산', center: [127.002, 36.79] },
  { code: '34050', name: '서산', center: [126.45, 36.784] },
  { code: '34060', name: '논산', center: [127.099, 36.187] },
  { code: '34070', name: '계룡', center: [127.249, 36.274] },
  { code: '34310', name: '금산', center: [127.488, 36.109] },
  { code: '34330', name: '부여', center: [126.909, 36.275] },
  { code: '34340', name: '서천', center: [126.691, 36.08] },
  { code: '34350', name: '청양', center: [126.802, 36.459] },
  { code: '34380', name: '태안', center: [126.298, 36.745] },
  { code: '34390', name: '당진', center: [126.628, 36.89] },
  { code: '35010', name: '전주', center: [127.148, 35.824] },
  { code: '35020', name: '군산', center: [126.737, 35.968] },
  { code: '35030', name: '익산', center: [126.958, 35.948] },
  { code: '35040', name: '정읍', center: [126.856, 35.57] },
  { code: '35050', name: '남원', center: [127.39, 35.416] },
  { code: '35060', name: '김제', center: [126.881, 35.803] },
  { code: '35320', name: '진안', center: [127.425, 35.792] },
  { code: '35330', name: '무주', center: [127.661, 35.908] },
  { code: '35340', name: '장수', center: [127.521, 35.647] },
  { code: '35350', name: '임실', center: [127.289, 35.617] },
  { code: '35360', name: '순창', center: [127.137, 35.374] },
  { code: '35370', name: '고창', center: [126.702, 35.436] },
  { code: '35380', name: '부안', center: [126.733, 35.732] },
  { code: '36010', name: '목포', center: [126.392, 34.812] },
  { code: '36020', name: '여수', center: [127.662, 34.76] },
  { code: '36030', name: '순천', center: [127.487, 34.951] },
  { code: '36040', name: '나주', center: [126.711, 35.016] },
  { code: '36060', name: '광양', center: [127.696, 34.94] },
  { code: '36320', name: '곡성', center: [127.292, 35.282] },
  { code: '36330', name: '구례', center: [127.463, 35.202] },
  { code: '36350', name: '고흥', center: [127.285, 34.611] },
  { code: '36380', name: '장흥', center: [126.907, 34.682] },
  { code: '36400', name: '해남', center: [126.599, 34.573] },
  { code: '36410', name: '영암', center: [126.697, 34.8] },
  { code: '36420', name: '무안', center: [126.482, 34.99] },
  { code: '36430', name: '함평', center: [126.517, 35.066] },
  { code: '36450', name: '장성', center: [126.785, 35.302] },
  { code: '36460', name: '완도', center: [126.755, 34.311] },
  { code: '36470', name: '진도', center: [126.263, 34.487] },
  { code: '36480', name: '신안', center: [126.107, 34.827] },
  { code: '37010', name: '포항', center: [129.343, 36.019] },
  { code: '37020', name: '경주', center: [129.225, 35.856] },
  { code: '37030', name: '김천', center: [128.114, 36.14] },
  { code: '37040', name: '안동', center: [128.73, 36.568] },
  { code: '37050', name: '구미', center: [128.344, 36.119] },
  { code: '37060', name: '영주', center: [128.624, 36.806] },
  { code: '37070', name: '영천', center: [128.939, 35.973] },
  { code: '37080', name: '상주', center: [128.159, 36.411] },
  { code: '37090', name: '문경', center: [128.187, 36.587] },
  { code: '37100', name: '경산', center: [128.741, 35.825] },
  { code: '37320', name: '의성', center: [128.697, 36.353] },
  { code: '37330', name: '청송', center: [129.057, 36.436] },
  { code: '37340', name: '영양', center: [129.112, 36.667] },
  { code: '37350', name: '영덕', center: [129.366, 36.415] },
  { code: '37360', name: '청도', center: [128.734, 35.647] },
  { code: '37370', name: '고령', center: [128.263, 35.727] },
  { code: '37380', name: '성주', center: [128.283, 35.919] },
  { code: '37390', name: '칠곡', center: [128.402, 35.995] },
  { code: '37400', name: '예천', center: [128.452, 36.658] },
  { code: '37410', name: '봉화', center: [128.732, 36.893] },
  { code: '37420', name: '울진', center: [129.4, 36.993] },
  { code: '37430', name: '울릉', center: [130.905, 37.484] },
  { code: '38010', name: '창원', center: [128.681, 35.228] },
  { code: '38030', name: '진주', center: [128.108, 35.18] },
  { code: '38050', name: '통영', center: [128.433, 34.854] },
  { code: '38060', name: '사천', center: [128.064, 35.003] },
  { code: '38070', name: '김해', center: [128.889, 35.229] },
  { code: '38080', name: '밀양', center: [128.746, 35.504] },
  { code: '38090', name: '거제', center: [128.621, 34.88] },
  { code: '38100', name: '양산', center: [129.037, 35.335] },
  { code: '38310', name: '의령', center: [128.262, 35.322] },
  { code: '38320', name: '함안', center: [128.406, 35.272] },
  { code: '38330', name: '창녕', center: [128.492, 35.545] },
  { code: '38340', name: '고성', center: [128.323, 34.973] },
  { code: '38350', name: '남해', center: [127.892, 34.837] },
  { code: '38360', name: '하동', center: [127.751, 35.067] },
  { code: '38370', name: '산청', center: [127.874, 35.416] },
  { code: '38380', name: '함양', center: [127.725, 35.521] },
  { code: '38390', name: '거창', center: [127.909, 35.687] },
  { code: '38400', name: '합천', center: [128.166, 35.567] },
]

const NEARBY_CITY_METERS = 15000
const EARTH_RADIUS_METERS = 6371008.8

function distanceMeters(a: Coordinate, b: Coordinate): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180
  const h = Math.sin(toRadians(b[1] - a[1]) / 2) ** 2 + Math.cos(toRadians(a[1])) * Math.cos(toRadians(b[1])) * Math.sin(toRadians(b[0] - a[0]) / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h))
}

/** The nearest city and every other city within 15 km. A bus ride near a city border can belong to either side. */
export function citiesNear(point: Coordinate): string[] {
  const byDistance = TAGO_CITIES.map((city) => ({ code: city.code, distance: distanceMeters(city.center, point) })).sort((a, b) => a.distance - b.distance)
  return byDistance.filter((entry, index) => index === 0 || entry.distance <= NEARBY_CITY_METERS).map((entry) => entry.code)
}

export function cityName(code: string): string {
  return TAGO_CITIES.find((city) => city.code === code)?.name ?? '시내'
}

/** The TAGO city code of a region name such as "울산", or null when the region has no code. */
export function cityCodeOf(name: string): string | null {
  return TAGO_CITIES.find((city) => city.name === name)?.code ?? null
}
