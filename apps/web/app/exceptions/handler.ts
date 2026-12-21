import app from '@adonisjs/core/services/app'
import { HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import type { StatusPageRange, StatusPageRenderer } from '@adonisjs/core/types/http'

export default class HttpExceptionHandler extends ExceptionHandler {
  /**
   * In debug mode, the exception handler will display verbose errors
   * with pretty printed stack traces.
   */
  protected debug = !app.inProduction

  /**
   * Status pages are used to display a custom HTML pages for certain error
   * codes. You might want to enable them in production only, but feel
   * free to enable them in development as well.
   */
  protected renderStatusPages = app.inProduction

  /**
   * Status pages is a collection of error code range and a callback
   * to return the HTML contents to send as a response.
   */
  protected statusPages: Record<StatusPageRange, StatusPageRenderer> = {
    '404': (error, { inertia }) => inertia.render('errors/not_found', { error }),
    '500..599': (error, { inertia }) => inertia.render('errors/server_error', { error }),
  }

  /**
   * The method is used for handling errors and returning
   * response to the client
   */
  async handle(error: unknown, ctx: HttpContext) {
    // A rolling deployment can briefly send an asset request to the previous image.
    // Let the browser retry that URL when the new image is ready.
    if (
      ctx.request.url().startsWith('/assets/') &&
      (error as { status?: number } | null)?.status === 404
    ) {
      return ctx.response.header('Cache-Control', 'no-store').notFound()
    }

    // Use the matched endpoint: the router also accepts its trailing-slash URL.
    const endpoint = ctx.route?.pattern
    const invalidCsrf = (error as { code?: string } | null)?.code === 'E_BAD_CSRF_TOKEN'
    if (
      invalidCsrf &&
      ((ctx.request.method() === 'PATCH' && endpoint === '/api/v1/videos/:id/details') ||
        (ctx.request.method() === 'DELETE' && endpoint === '/videos/:id') ||
        (ctx.request.method() === 'POST' && endpoint === '/api/v1/videos/:id/remixes') ||
        (ctx.request.method() === 'POST' && endpoint === '/api/v1/videos/:id/edits') ||
        (ctx.request.method() === 'POST' && endpoint === '/api/v1/videos/:id/cover') ||
        (ctx.request.method() === 'POST' && endpoint === '/api/v1/videos/:videoId/transcription') ||
        endpoint?.startsWith('/settings/') ||
        endpoint === '/api/v1/videos/:id/like' ||
        endpoint === '/api/v1/videos/:id/bookmark' ||
        endpoint === '/api/v1/videos/:id/reports' ||
        endpoint === '/api/v1/search/history' ||
        endpoint === '/api/v1/videos/:id/comments' ||
        endpoint === '/api/v1/videos/:id/comments/:commentId')
    ) {
      return ctx.response.header('Cache-Control', 'no-store').status(419).send({
        message: 'La session de modification a expiré.',
      })
    }
    if (
      ctx.request.method() === 'POST' &&
      (endpoint === '/register' || endpoint === '/register/invitation') &&
      invalidCsrf
    ) {
      // Shield normally flashes the request body, including an exchange token or
      // camelCase passwordConfirmation. Refuse CSRF without persisting any input.
      const message = 'La session a expiré. Recharge la page avant de rouvrir ton invitation.'
      if (endpoint === '/register' && ctx.request.header('x-inertia')) {
        ctx.session.flashErrors({ general: message })
        return ctx.response.header('Cache-Control', 'no-store').redirect('/register')
      }
      return ctx.response.header('Cache-Control', 'no-store').forbidden({
        message,
      })
    }
    return super.handle(error, ctx)
  }

  /**
   * The method is used to report error to the logging service or
   * the a third party error monitoring service.
   *
   * @note You should not attempt to send a response from this method.
   */
  async report(error: unknown, ctx: HttpContext) {
    return super.report(error, ctx)
  }
}
