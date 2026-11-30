import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { publicHost } from '../../shared/public_site.js'

export default class SearchIndexMiddleware {
  async handle({ request, response }: HttpContext, next: NextFn) {
    if (request.hostname() !== publicHost || request.url() !== '/') {
      response.header('X-Robots-Tag', 'noindex')
    }
    return next()
  }
}
