export interface ArucoPoint { x: number; y: number }
export interface ArucoMarker { id: number; corners: ArucoPoint[]; hammingDistance: number }
export interface ArucoDetector { detectImage(width: number, height: number, data: Uint8ClampedArray | number[]): ArucoMarker[] }
export const AR: {
  Detector: new (config?: { dictionaryName?: string; maxHammingDistance?: number }) => ArucoDetector
  Dictionary: new (name: string) => { codeList: Array<number | string | number[]>; nBits: number; markSize: number; tau: number }
  DICTIONARIES: Record<string, { nBits: number; tau: number; codeList: unknown[] }>
}
