#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { canonicalMetadata, regions, validateMetadata } from './metadata.mjs'
import { CliError, MAX_TRANSCRIPT_BYTES, readBounded, readLocalFile, readVideo } from './source.mjs'

const usage = {
  usage: 'memebank-upload <fichier-ou-url> [options] | memebank-upload --list-categories',
  sources: ['Fichier local', 'URL directe HTTP(S)', 'Fiche vidéo Wikimedia Commons (File:)'],
  options: {
    '--title, --name': 'Titre facultatif.',
    '--region': `Territoire parmi ${regions.join(', ')}.`,
    '--description': 'Description facultative de 5 000 caractères maximum.',
    '--person': 'Nom de 2 à 100 caractères. Répétable jusqu’à 20 fois.',
    '--list-categories':
      'Liste les catégories actives et le droit de création. Sans source ni option d’import.',
    '--category':
      'Nom de 2 à 60 caractères. Répétable jusqu’à 20 fois. Création soumise à autorisation.',
    '--transcript-file': 'Chemin du fichier de transcription en texte UTF-8.',
    '--transcript': 'Transcription en texte. Alternative à --transcript-file.',
    '--publish': 'Publication dans la banque commune, déjà activée par défaut.',
    '--idempotency-key': 'Clé personnalisée pour répéter un import.',
    '--help': 'Affiche cette aide.',
  },
  environment: [
    'MEMEBANK_URL',
    'MEMEBANK_UPLOAD_TOKEN',
    'MEMEBANK_DEV_BASIC_AUTH (DEV uniquement)',
  ],
}

function multipartText(value) {
  // FormData uses CRLF on the wire. Hash and size-check the same text we send.
  return value?.replace(/\r\n|\r|\n/g, '\r\n')
}

function argumentsFrom(argv) {
  let args
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'title': { type: 'string' },
        'region': { type: 'string' },
        'description': { type: 'string' },
        'person': { type: 'string', multiple: true },
        'list-categories': { type: 'boolean' },
        'category': { type: 'string', multiple: true },
        'name': { type: 'string' },
        'transcript-file': { type: 'string' },
        'transcript': { type: 'string' },
        'publish': { type: 'boolean' },
        'idempotency-key': { type: 'string' },
        'help': { type: 'boolean' },
      },
    })
  } catch {
    throw new CliError('INVALID_ARGUMENTS', 'Options invalides. Consulte memebank-upload --help.')
  }
  const { values, positionals } = args
  if (values['list-categories']) {
    if (positionals.length || Object.keys(values).length !== 1) {
      throw new CliError(
        'INVALID_ARGUMENTS',
        'Utilise --list-categories seul, sans source ni autre option.'
      )
    }
    return { listCategories: true }
  }
  if (values.help) return { help: true }
  if (positionals.length !== 1 || !positionals[0]) {
    throw new CliError('INVALID_ARGUMENTS', 'Indique un seul fichier vidéo ou une URL vidéo.')
  }
  if (values.title !== undefined && values.name !== undefined) {
    throw new CliError('INVALID_ARGUMENTS', 'Utilise soit --title, soit --name.')
  }
  if (values.transcript !== undefined && values['transcript-file'] !== undefined) {
    throw new CliError('INVALID_ARGUMENTS', 'Utilise soit --transcript, soit --transcript-file.')
  }
  const title = multipartText((values.title ?? values.name)?.trim()) || undefined
  if (title && Array.from(title).length > 255) {
    throw new CliError('INVALID_TITLE', 'Le titre dépasse 255 caractères.')
  }
  const metadata = validateMetadata({
    region: values.region,
    description: multipartText(values.description),
    persons: values.person,
    categories: values.category,
  })
  if (metadata.error) throw new CliError(...metadataErrors.get(metadata.error))
  const key = values['idempotency-key']
  if (key !== undefined && !/^[A-Za-z0-9._-]{1,128}$/.test(key)) {
    throw new CliError(
      'INVALID_IDEMPOTENCY_KEY',
      'La clé doit contenir 1 à 128 caractères ASCII alphanumériques ou les caractères . _ -'
    )
  }
  return {
    source: positionals[0],
    metadata,
    title,
    transcript: values.transcript,
    transcriptFile: values['transcript-file'],
    key,
  }
}

function configFrom(env) {
  let base
  try {
    base = new URL(env.MEMEBANK_URL)
  } catch {
    throw new CliError('INVALID_MEMEBANK_URL', 'Indique une URL valide dans MEMEBANK_URL.')
  }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname)
  const secure = base.protocol === 'https:'
  if (
    !(secure || (local && base.protocol === 'http:')) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  ) {
    throw new CliError(
      'INVALID_MEMEBANK_URL',
      'MEMEBANK_URL doit contenir l’origine HTTPS de MemeBank seule. HTTP est réservé à la boucle locale.'
    )
  }

  const token = env.MEMEBANK_UPLOAD_TOKEN
  if (!token || !/^[\x21-\x7e]+$/.test(token)) {
    throw new CliError(
      'INVALID_UPLOAD_TOKEN',
      'Fournis un jeton d’import valide dans MEMEBANK_UPLOAD_TOKEN.'
    )
  }
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` }
  const ingress = env.MEMEBANK_DEV_BASIC_AUTH
  if (ingress) {
    if (
      !['https://dev-memebank.marvinl.com', 'https://memebank-dev.marvinl.com'].includes(
        base.origin
      ) ||
      !/^[^:\r\n]+:[^\r\n]+$/.test(ingress)
    ) {
      throw new CliError(
        'INVALID_DEV_AUTH',
        'MEMEBANK_DEV_BASIC_AUTH attend utilisateur:motdepasse et s’applique uniquement aux adresses DEV de MemeBank.'
      )
    }
    headers.Authorization = `Basic ${Buffer.from(ingress, 'utf8').toString('base64')}`
    headers['X-MemeBank-Upload-Token'] = token
  }
  return { base, headers }
}

async function readTranscript({ transcript, transcriptFile }) {
  if (transcriptFile !== undefined) {
    const bytes = await readLocalFile(transcriptFile, MAX_TRANSCRIPT_BYTES, 'de transcription')
    try {
      transcript = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new CliError('INVALID_TRANSCRIPT', 'Enregistre la transcription en texte UTF-8.')
    }
  }
  transcript = multipartText(transcript)
  if (transcript?.includes('\0')) {
    throw new CliError('INVALID_TRANSCRIPT', 'La transcription contient un caractère NUL.')
  }
  if (transcript !== undefined && Buffer.byteLength(transcript) > MAX_TRANSCRIPT_BYTES) {
    throw new CliError('INVALID_TRANSCRIPT', 'La transcription dépasse 64 Kio.')
  }
  return transcript?.trim() ? transcript : undefined
}

async function idempotencyKey(blob, { title, transcript, ...metadata }) {
  const hash = createHash('sha256')
  for await (const chunk of blob.stream()) hash.update(chunk)
  const video = hash.digest('hex')
  const payload = JSON.stringify({
    video,
    title: title ?? null,
    transcript: transcript ?? null,
    publish: true,
    ...canonicalMetadata(metadata),
  })
  return createHash('sha256').update(payload).digest('hex')
}

const metadataErrors = new Map([
  ['invalid_region', ['INVALID_REGION', `Choisis un territoire parmi ${regions.join(', ')}.`]],
  [
    'invalid_description',
    ['INVALID_DESCRIPTION', 'Limite la description à 5 000 caractères sans caractère NUL.'],
  ],
  [
    'invalid_persons',
    [
      'INVALID_PERSONS',
      'Indique au plus 20 personnes de 2 à 100 caractères chacune, sans caractère NUL.',
    ],
  ],
  [
    'invalid_categories',
    [
      'INVALID_CATEGORIES',
      'Indique au plus 20 catégories de 2 à 60 caractères chacune, sans caractère NUL.',
    ],
  ],
])

const httpErrors = new Map([
  ...[...metadataErrors].map(([key, value]) => ['400:' + key, value]),
  [
    '403:category_creation_not_allowed',
    [
      'CATEGORY_CREATION_NOT_ALLOWED',
      'Ce compte ne peut pas créer de catégorie. Utilise des catégories existantes.',
    ],
  ],
  [
    '422:category_disabled',
    ['CATEGORY_DISABLED', 'Une catégorie est désactivée. Retire-la avant de relancer.'],
  ],
  [
    400,
    [
      'INVALID_UPLOAD',
      'MemeBank a refusé les champs ou le fichier. Vérifie le format et les options.',
    ],
  ],
  [401, ['UNAUTHORIZED', 'Vérifie le jeton d’import et, sur DEV, le secret d’accès.']],
  [403, ['FORBIDDEN', 'Utilise un jeton avec les droits video:upload et video:publish.']],
  [404, ['ENDPOINT_NOT_FOUND', 'Vérifie MEMEBANK_URL et la disponibilité de la route d’import.']],
  [
    409,
    [
      'IDEMPOTENCY_CONFLICT',
      'Vérifie que la clé d’idempotence correspond à ces mêmes données avant de relancer.',
    ],
  ],
  [413, ['UPLOAD_TOO_LARGE', 'Le serveur refuse la taille du fichier ou de la requête.']],
  [422, ['INVALID_UPLOAD', 'Vérifie le format vidéo, la taille et les métadonnées.']],
  [429, ['RATE_LIMITED', 'Attends avant de relancer avec la même clé d’idempotence.']],
])

async function upload(config, { blob, filename }, metadata, key) {
  const body = new FormData()
  body.set('video', blob, filename)
  if (metadata.title !== undefined) body.set('title', metadata.title)
  if (metadata.transcript !== undefined) body.set('transcript', metadata.transcript)
  if (metadata.region) body.set('region', metadata.region)
  if (metadata.description) body.set('description', metadata.description)
  if (metadata.persons.length) body.set('persons', JSON.stringify(metadata.persons))
  if (metadata.categories.length) body.set('categories', JSON.stringify(metadata.categories))
  body.set('publish', 'true')
  const { result, invalid, status } = await requestJson(config, '/api/agent/video-import', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body,
    limit: 16 * 1024,
  })
  if (
    typeof result?.videoId !== 'string' ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(result.videoId) ||
    typeof result.replayed !== 'boolean' ||
    typeof result.isPublished !== 'boolean'
  ) {
    throw invalid
  }
  if (!result.isPublished) {
    throw new CliError(
      'PUBLICATION_NOT_CONFIRMED',
      'MemeBank a reçu l’import mais la publication dans la banque commune reste à vérifier.',
      status
    )
  }
  const { videoId, replayed, isPublished, processingQueued } = result
  return {
    videoId,
    replayed,
    isPublished,
    ...(typeof processingQueued === 'boolean' ? { processingQueued } : {}),
  }
}

async function listCategories(config) {
  const { result, invalid } = await requestJson(config, '/api/agent/categories', {
    method: 'GET',
    limit: 1024 * 1024,
  })
  if (
    !Array.isArray(result?.categories) ||
    typeof result.canCreateCategories !== 'boolean' ||
    Object.keys(result).length !== 2 ||
    !result.categories.every(
      (entry) =>
        typeof entry?.name === 'string' &&
        Object.keys(entry).length === 1 &&
        entry.name.trim() &&
        entry.name.isWellFormed() &&
        !entry.name.includes('\0')
    )
  ) {
    throw invalid
  }
  return {
    categories: result.categories.map(({ name }) => name),
    canCreateCategories: result.canCreateCategories,
  }
}

const listErrors = new Map([
  [401, httpErrors.get(401)],
  [403, ['FORBIDDEN', 'Utilise un jeton avec le droit video:upload.']],
  [
    404,
    ['ENDPOINT_NOT_FOUND', 'Vérifie MEMEBANK_URL et la disponibilité de la liste des catégories.'],
  ],
  [429, ['RATE_LIMITED', 'Attends avant de redemander les catégories.']],
])

async function requestJson(
  { base, headers },
  path,
  { method, headers: extraHeaders, body, limit }
) {
  const listing = method === 'GET'
  const signal = AbortSignal.timeout(120_000)
  try {
    const response = await fetch(new URL(path, base), {
      method,
      headers: { ...headers, ...extraHeaders },
      body,
      redirect: 'manual',
      signal,
    })
    if (!response.ok) {
      let detail
      if (
        !listing &&
        response.body &&
        [400, 403, 422].includes(response.status) &&
        response.headers.get('content-type')?.split(';')[0].trim() === 'application/json'
      ) {
        try {
          const bytes = await readBounded(response.body, 4096, new Error())
          const error = JSON.parse(bytes.toString('utf8'))?.error
          if (typeof error === 'string') detail = httpErrors.get(`${response.status}:${error}`)
        } catch {
          // Fall back to the status without echoing any content from the server.
        }
      } else {
        await response.body?.cancel().catch(() => {})
      }
      if (response.status >= 300 && response.status < 400) {
        throw new CliError(
          'UPLOAD_REDIRECT',
          'MemeBank redirige la requête. Indique directement son origine finale.',
          response.status
        )
      }
      if (listing) {
        const [code, message] = listErrors.get(response.status) ?? [
          'CATEGORY_LIST_FAILED',
          'Impossible de récupérer les catégories de MemeBank.',
        ]
        throw new CliError(code, message, response.status)
      }
      const [code, message] = detail ??
        httpErrors.get(response.status) ?? [
          'UPLOAD_FAILED',
          'MemeBank a refusé ou interrompu l’import. Relance avec la même clé si l’échec est temporaire.',
        ]
      throw new CliError(code, message, response.status)
    }
    const invalid = new CliError(
      'INVALID_RESPONSE',
      listing
        ? 'MemeBank a renvoyé une liste de catégories inattendue.'
        : 'MemeBank a renvoyé une réponse inattendue. Relance avec la même clé.',
      response.status
    )
    if (!response.body) throw invalid
    const bytes = await readBounded(response.body, limit, invalid)
    try {
      const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      return { result, invalid, status: response.status }
    } catch {
      throw invalid
    }
  } catch (error) {
    if (error instanceof CliError) throw error
    if (signal.aborted) {
      throw new CliError(
        'UPLOAD_TIMEOUT',
        listing
          ? 'La demande de catégories a dépassé 120 secondes.'
          : 'L’envoi a dépassé 120 secondes. Relance avec la même clé.'
      )
    }
    throw new CliError(
      'UPLOAD_NETWORK_ERROR',
      listing
        ? 'Connexion à MemeBank interrompue. Vérifie MEMEBANK_URL.'
        : 'Connexion à MemeBank interrompue. Vérifie MEMEBANK_URL et relance avec la même clé.'
    )
  }
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2))
  if (args.help) return usage
  const config = configFrom(process.env)
  if (args.listCategories) return listCategories(config)
  const transcript = await readTranscript(args)
  const video = await readVideo(args.source)
  const metadata = { title: args.title, transcript, ...args.metadata }
  const blob =
    video.bytes instanceof Blob
      ? video.bytes.slice(0, video.bytes.size, video.type)
      : new Blob([video.bytes], { type: video.type })
  let key = args.key
  if (!key) {
    try {
      key = await idempotencyKey(blob, metadata)
    } catch {
      throw new CliError('FILE_READ_FAILED', 'Impossible de lire le fichier vidéo.')
    }
  }
  return upload(config, { blob, filename: video.filename }, metadata, key)
}

try {
  console.log(JSON.stringify(await main()))
} catch (error) {
  const { code, message, status } =
    error instanceof CliError
      ? error
      : new CliError('INTERNAL_ERROR', 'Erreur inattendue avant la fin de l’import.')
  console.error(JSON.stringify({ error: { code, message, status } }))
  process.exitCode = 1
}
