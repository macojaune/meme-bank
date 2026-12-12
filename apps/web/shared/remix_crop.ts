export const formats = ['original', '16:9', '9:16', '1:1', 'free'] as const
export type Format = (typeof formats)[number]
export type Size = { width: number; height: number }
export type Crop = Size & {
  format: Format
  sourceWidth: number
  sourceHeight: number
  x: number
  y: number
}

export const MAX_DIMENSION = 4096

export function ratio(format: Format, source: Size) {
  switch (format) {
    case 'original':
      return source.width / source.height
    case '16:9':
      return 16 / 9
    case '9:16':
      return 9 / 16
    case '1:1':
      return 1
    case 'free':
      return null
  }
}

// All coordinates are integer pixels in the oriented image, after pixel aspect correction.
export function validCrop(crop: Crop) {
  const { x, y, width, height, sourceWidth, sourceHeight, format } = crop
  if (
    !formats.includes(format) ||
    ![x, y, width, height, sourceWidth, sourceHeight].every(Number.isInteger) ||
    sourceWidth > MAX_DIMENSION ||
    sourceHeight > MAX_DIMENSION ||
    x < 0 ||
    y < 0 ||
    width < 2 ||
    height < 2 ||
    x + width > sourceWidth ||
    y + height > sourceHeight
  )
    return false
  const aspect = ratio(format, { width: sourceWidth, height: sourceHeight })
  // One axis may have to round to the nearest pixel.
  return (
    aspect === null ||
    Math.round(width / aspect) === height ||
    Math.round(height * aspect) === width
  )
}
