
export const repairCount = unit =>
  Number(unit?.repair_camera_count ?? unit?.down_camera_count ?? 0)

export const manualCount = unit =>
  Number(unit?.manual_camera_count ?? 0)

export const repairCameras = unit => [
  ...(Array.isArray(unit?.camera_snapshot)
    ? unit.camera_snapshot : []),
  ...(Array.isArray(unit?.manual_camera_snapshot)
    ? unit.manual_camera_snapshot.map(c => ({...c,source:'manual'}))
    : [])
]

export const normalizeRepairIp = ip =>
  String(ip || '').split('/')[0].trim()
