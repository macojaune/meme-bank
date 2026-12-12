import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type {
  AITranscriptionService,
  TranscriptionResult,
  TranscriptionOptions,
} from '../ai_interfaces.js'
import aiConfig from '../ai_config.js'

const execute = promisify(execFile)

type WhisperSegment = { offsets: { from: number; to: number }; text: string }

export function readWhisperResult(json: string, language: string): TranscriptionResult {
  const { transcription } = JSON.parse(json) as { transcription: WhisperSegment[] }
  const segments = transcription
    .map(({ offsets, text }) => ({
      start: offsets.from / 1000,
      end: offsets.to / 1000,
      text: text.trim().replace(/\s+/g, ' '),
    }))
    .filter((segment) => segment.text)
  return { language, segments, text: segments.map((segment) => segment.text).join(' ') }
}

/** Receives a local mono 16 kHz WAV, already isolated on the correct storage disk. */
export class WhisperCppTranscriptionService implements AITranscriptionService {
  private modelPath = aiConfig.whispercpp.modelPath
  private whisperPath = aiConfig.whispercpp.cliPath

  async transcribe(filePath: string, options?: TranscriptionOptions): Promise<TranscriptionResult> {
    const language = options?.language || 'fr'
    if (!this.validateFile(filePath).valid) throw new Error('Expected WAV audio')
    try {
      await execute(
        this.whisperPath,
        ['-f', filePath, '-m', this.modelPath, '-l', language, '-oj', '-of', filePath],
        { timeout: 300_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }
      )
      return readWhisperResult(await readFile(filePath + '.json', 'utf8'), language)
    } catch {
      // stderr and stdout may include private speech. Never send them to Redis or application logs.
      throw new Error('Whisper transcription failed')
    }
  }

  async healthCheck() {
    try {
      await Promise.all([access(this.whisperPath), access(this.modelPath)])
      return { healthy: true }
    } catch {
      return { healthy: false, message: 'Whisper binary or model unavailable' }
    }
  }

  getSupportedLanguages() {
    return aiConfig.supportedLanguages
  }

  validateFile(filePath: string) {
    return { valid: filePath.endsWith('.wav') }
  }
}
