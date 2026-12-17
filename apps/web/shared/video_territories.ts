import limits from 'memebank-upload/upload-limits.json' with { type: 'json' }

export const VIDEO_TERRITORIES = limits.territories
export const VIDEO_TERRITORY_IDS = VIDEO_TERRITORIES.map(({ id }) => id)
