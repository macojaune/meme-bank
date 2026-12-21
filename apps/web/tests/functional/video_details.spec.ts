import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { DateTime } from 'luxon'
import User from '#models/user'
import Category from '#models/category'
import Video from '#models/video'
import VideoRemix from '#models/video_remix'
import Person from '#models/person'
import Notification from '#models/notification'
import env from '#start/env'
import type { VideoVersion } from '../../shared/video_version.js'

const origin = 'http://127.0.0.1:46388'
const password = randomUUID()
const authPayload = { title: 'Titre corrigé', personIds: [], newPeople: [], categoryIds: [] }

class Session {
  private cookies = new Map<string, string>()

  private inertiaVersion?: string

  async request(
    path: string,
    method = 'GET',
    payload?: object,
    csrf = true,
    inertia = false
  ): Promise<Response> {
    const headers = new Headers({ accept: 'application/json' })
    if (inertia) {
      headers.set('x-inertia', 'true')
      if (this.inertiaVersion) headers.set('x-inertia-version', this.inertiaVersion)
    }
    headers.set('cookie', [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; '))
    if (payload) {
      headers.set('content-type', 'application/json')
      if (csrf)
        headers.set('x-xsrf-token', decodeURIComponent(this.cookies.get('XSRF-TOKEN') ?? ''))
    }

    const response = await fetch(origin + path, {
      headers,
      method,
      body: JSON.stringify(payload),
      redirect: 'manual',
    })

    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0]
      const separator = pair.indexOf('=')
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    if (inertia && !this.inertiaVersion && response.status === 409) {
      this.inertiaVersion = ((await response.json()) as { version: string }).version
      if (!this.inertiaVersion) throw new Error('Missing Inertia version')
      return this.request(path, method, payload, csrf, true)
    }
    return response
  }

  async login(user: User) {
    await this.request('/login')
    const response = await this.request('/login', 'POST', { email: user.email, password })
    if (response.headers.get('location') !== '/gallery') throw new Error('Fixture login failed')
  }
}

test.group('Video details — isolated HTTP and PostgreSQL', (group) => {
  if (process.env.MEMEBANK_VIDEO_DETAILS_TESTS !== '1') {
    test('requires a disposable PostgreSQL database').skip()
    return
  }

  const owner = new Session()
  const editor = new Session()
  const member = new Session()
  let ownedVideo: Video
  let privateVideo: Video
  let path: string
  let person: Person

  group.setup(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_PORT !== '46385' ||
      process.env.DB_DATABASE !== 'memebank_details_fixture' ||
      process.env.PORT !== '46388' ||
      (await db.connection().schema.hasTable('users'))
    ) {
      throw new Error('Use a fresh disposable PostgreSQL database')
    }
    const migrations = new MigrationRunner(db, app, { direction: 'up' })
    await migrations.run()
    if (migrations.error) throw migrations.error

    const [videoOwner, videoEditor, videoMember] = await Promise.all(
      ['owner', 'editor', 'member'].map((role) =>
        User.create({ email: `${role}@example.invalid`, password })
      )
    )
    env.set('VIDEO_METADATA_EDITOR_ID', videoEditor.id)
    person = await Person.create({ name: 'Personne déjà liée' })
    const fixture = {
      title: '',
      filePath: 'videos/fixture.mp4',
      userId: videoOwner.id,
      uploadDate: DateTime.now(),
      skipAutoTranscription: true,
    }
    ownedVideo = await Video.create({ ...fixture, isPublished: true })
    privateVideo = await Video.create({ ...fixture, isPublished: false })
    await ownedVideo.related('persons').attach({ [person.id]: { notes: 'Notes existantes' } })
    path = `/api/v1/videos/${ownedVideo.id}/details`
    await Promise.all([
      owner.login(videoOwner),
      editor.login(videoEditor),
      member.login(videoMember),
    ])
  })

  test('only the member API exposes the video list', async ({ assert }) => {
    const guest = new Session()
    const memberList = await member.request('/videos')
    const guestList = await guest.request('/videos')
    const guestApi = await guest.request('/api/v1/videos')
    const memberApi = await member.request('/api/v1/videos')

    assert.equal(memberList.status, 404)
    assert.equal(guestList.status, 404)
    assert.equal(guestApi.status, 401)
    assert.equal(memberApi.status, 200)
  })

  test('notification inbox and read receipts belong to the recipient', async ({ assert }) => {
    const user = await User.create({ email: randomUUID() + '@example.invalid', password })
    const recipient = new Session()
    await recipient.login(user)
    const notification = await Notification.create({
      userId: user.id,
      actorId: ownedVideo.userId,
      type: 'correction',
      title: 'Transcription corrigée',
      resourceType: 'video',
      resourceId: privateVideo.id,
    })
    const endpoint = '/notifications/' + notification.id + '/read'
    const inbox = async (session: Session) => {
      const result = await session.request('/notifications', 'GET', undefined, true, true)
      assert.equal(result.status, 200)
      assert.include(result.headers.get('cache-control') ?? '', 'no-store')
      return (
        (await result.json()) as {
          props: { notifications: { id: string; isRead: boolean; video: { id: string } | null }[] }
        }
      ).props.notifications
    }
    const guest = await new Session().request('/notifications')
    assert.equal(guest.status, 302)
    assert.equal(guest.headers.get('location'), '/login')
    const initial = await inbox(recipient)
    assert.lengthOf(initial, 1)
    assert.equal(initial[0].id, notification.id)
    assert.isFalse(initial[0].isRead)
    assert.isNull(initial[0].video)
    const memberInbox = await inbox(member)
    assert.notInclude(
      memberInbox.map((item) => item.id),
      notification.id
    )
    const denied = await member.request(endpoint, 'PATCH', {})
    assert.equal(denied.status, 404)
    await recipient.request(endpoint, 'PATCH', {}, false)
    await notification.refresh()
    assert.isFalse(notification.isRead)

    await notification.merge({ resourceId: ownedVideo.id }).save()
    const updatedInbox = await inbox(recipient)
    assert.equal(updatedInbox[0].video?.id, ownedVideo.id)
    const markRead = await recipient.request(endpoint, 'PATCH', {})
    assert.equal(markRead.headers.get('location'), '/notifications')
    await notification.refresh()
    const readAt = notification.readAt?.toMillis()
    assert.isNumber(readAt)
    const readInbox = await inbox(recipient)
    assert.isTrue(readInbox[0].isRead)
    await recipient.request(endpoint, 'PATCH', {})
    await notification.refresh()
    assert.equal(notification.readAt?.toMillis(), readAt)
  })

  test('member edits require ownership and metadata edits require visibility', async ({
    assert,
  }) => {
    const anonymous = new Session()
    const guest = await anonymous.request(path)
    const ordinaryRead = await member.request(path)
    const ordinaryWrite = await member.request(path, 'PATCH', authPayload)
    const privateEdit = await editor.request(
      `/api/v1/videos/${privateVideo.id}/details`,
      'PATCH',
      authPayload
    )
    const noCsrf = await owner.request(path, 'PATCH', authPayload, false)
    const noCategoryCreation = await owner.request(path, 'PATCH', {
      ...authPayload,
      newCategory: 'Réactions',
    })
    assert.equal(guest.status, 401)
    assert.equal(ordinaryRead.status, 200)
    assert.equal(((await ordinaryRead.json()) as { canEdit: boolean }).canEdit, false)
    assert.equal(ordinaryWrite.status, 403)
    assert.equal(privateEdit.status, 404)
    assert.equal(noCsrf.status, 419)
    assert.equal(noCategoryCreation.status, 403)
  })

  test('only owners and admins can delete published videos and rendered remixes survive', async ({
    assert,
    cleanup,
  }) => {
    const originals = drive.fake('spaces')
    const clips = drive.fake('agentSpaces')
    cleanup(() => {
      drive.restore('spaces')
      drive.restore('agentSpaces')
    })
    const admin = new Session()
    const reviewer = new Session()
    const account = await User.create({ email: randomUUID() + '@example.invalid', password })
    await account.refresh()
    assert.isFalse(account.isAdmin)
    await admin.login(account)
    await account.merge({ isAdmin: true }).save()
    const moderator = await User.create({
      email: randomUUID() + '@example.invalid',
      password,
      canReviewReports: true,
    })
    await reviewer.login(moderator)
    const source = await Video.create({
      userId: ownedVideo.userId,
      title: 'Source à modérer',
      filePath: 'videos/admin-source.mp4',
      thumbnailPath: 'thumbnails/admin-source.jpg',
      uploadDate: DateTime.now(),
      isPublished: true,
    })
    const draft = await Video.create({
      userId: moderator.id,
      title: 'Remix personnel',
      filePath: 'videos/admin-remix.mp4',
      uploadDate: DateTime.now(),
      isPublished: false,
      skipAutoTranscription: true,
      remixedFromVideoId: source.id,
    })
    const remix = await VideoRemix.create({
      id: randomUUID(),
      requesterId: moderator.id,
      sourceVideoId: source.id,
      videoId: draft.id,
      idempotencyKey: randomUUID(),
      fingerprint: randomUUID(),
      title: draft.title,
      startMs: 0,
      endMs: 1000,
      status: 'ready',
    })
    await originals.put(source.filePath, 'source')
    await originals.put(source.thumbnailPath!, 'cover')
    await clips.put(draft.filePath, 'remix')
    const details = '/api/v1/videos/' + source.id + '/details'
    const remove = '/videos/' + source.id
    const permissions = async (session: Session) => {
      const read = await session.request(details)
      assert.equal(read.status, 200)
      return (await read.json()) as { canEdit: boolean; canDelete: boolean }
    }
    for (const session of [member, editor, reviewer]) {
      assert.include(await permissions(session), { canEdit: session === editor, canDelete: false })
      const denied = await session.request(remove, 'DELETE', { isAdmin: true })
      assert.equal(denied.status, 403)
    }
    assert.include(await permissions(owner), { canDelete: true })
    assert.include(await permissions(admin), { canEdit: true, canDelete: true })
    const edit = await admin.request(details, 'PATCH', authPayload)
    assert.equal(edit.status, 200)
    const unprotected = await admin.request(remove, 'DELETE', {}, false)
    assert.equal(unprotected.status, 419)
    const hidden = '/api/v1/videos/' + draft.id + '/details'
    const invisible = await admin.request(hidden)
    assert.equal(invisible.status, 404)
    const privateEdit = await admin.request(hidden, 'PATCH', authPayload)
    assert.equal(privateEdit.status, 404)
    const privateDelete = await admin.request('/videos/' + draft.id, 'DELETE', {})
    assert.equal(privateDelete.status, 404)
    originals.assertExists([source.filePath, source.thumbnailPath!])
    const deleted = await admin.request(remove, 'DELETE', {})
    assert.equal(deleted.headers.get('location'), '/gallery')
    assert.isNull(await Video.find(source.id))
    originals.assertMissing([source.filePath, source.thumbnailPath!])
    await remix.refresh()
    await draft.refresh()
    assert.isNull(remix.sourceVideoId)
    assert.isNull(draft.remixedFromVideoId)
    assert.isFalse(draft.isPublished)
    const ownDraft = await reviewer.request(hidden)
    assert.equal(ownDraft.status, 200)
    assert.equal(Buffer.from(await clips.getBytes(draft.filePath)).toString(), 'remix')
    const mediaDenied = await admin.request('/api/v1/videos/' + draft.id + '/media')
    assert.equal(mediaDenied.status, 404)
    const media = await reviewer.request('/videos/stream/' + draft.id)
    assert.equal(media.status, 200)
    assert.equal(await media.text(), 'remix')
  })

  test('video deletion returns to the selected collection tab or falls back to the gallery', async ({
    assert,
    cleanup,
  }) => {
    const disk = drive.fake('agentSpaces')
    cleanup(() => drive.restore('agentSpaces'))
    const cases = [
      [{ collectionTab: 'drafts' }, '/dashboard?tab=drafts'],
      [{ collectionTab: 'videos' }, '/dashboard'],
      [{ collectionTab: 'favorites' }, '/dashboard?tab=favorites'],
      [{ collectionTab: 'remixes' }, '/dashboard?tab=remixes'],
      [{}, '/gallery'],
      [{ collectionTab: 'unknown' }, '/gallery'],
      [{ collectionTab: '__proto__' }, '/gallery'],
      [{ collectionTab: 'https://example.invalid/' }, '/gallery'],
    ] as const
    for (const [payload, destination] of cases) {
      const video = await Video.create({
        userId: ownedVideo.userId,
        title: 'Brouillon à supprimer',
        filePath: 'videos/' + randomUUID() + '.mp4',
        uploadDate: DateTime.now(),
        isPublished: false,
        skipAutoTranscription: true,
      })
      await disk.put(video.filePath, 'draft')
      const response = await owner.request('/videos/' + video.id, 'DELETE', payload, true, true)
      assert.equal(response.headers.get('location'), destination)
      assert.isNull(await Video.find(video.id))
      disk.assertMissing(video.filePath)
    }
  })

  test('admins can review reports and manage published videos without an owner', async ({
    assert,
    cleanup,
  }) => {
    const disk = drive.fake('agentSpaces')
    cleanup(() => drive.restore('agentSpaces'))
    const user = await User.create({
      email: randomUUID() + '@example.invalid',
      password,
      isAdmin: true,
    })
    const admin = new Session()
    await admin.login(user)
    const orphan = await Video.create({
      userId: null,
      title: 'Archive sans auteur',
      filePath: 'videos/anonymous.mp4',
      uploadDate: DateTime.now(),
      isPublished: true,
      skipAutoTranscription: true,
    })
    await disk.put(orphan.filePath, 'anonymous')
    const endpoint = '/api/v1/videos/' + orphan.id
    const report = await member.request(endpoint + '/reports', 'POST', { reason: 'spam' })
    assert.equal(report.status, 201)
    const { id } = await db.from('reports').where('video_id', orphan.id).firstOrFail()
    const queue = await admin.request('/moderation', 'GET', undefined, true, true)
    assert.equal(queue.status, 200)
    const review = await admin.request('/moderation/' + id, 'PATCH', { status: 'resolved' })
    assert.equal(review.headers.get('location'), '/moderation')
    const resolved = await db.from('reports').where('id', id).firstOrFail()
    assert.equal(resolved.admin_id, user.id)
    const edit = await admin.request(endpoint + '/details', 'PATCH', authPayload)
    assert.equal(edit.status, 200)
    assert.include((await edit.json()) as object, { canDelete: true, canEdit: true })
    const deleted = await admin.request('/videos/' + orphan.id, 'DELETE', {})
    assert.equal(deleted.headers.get('location'), '/gallery')
    assert.isNull(await Video.find(orphan.id))
    disk.assertMissing(orphan.filePath)
  })

  test('members can write comments on visible videos and only change their own', async ({
    assert,
  }) => {
    const endpoint = `/api/v1/videos/${ownedVideo.id}/comments`
    const privateEndpoint = `/api/v1/videos/${privateVideo.id}/comments`
    const anonymous = new Session()
    const guest = await anonymous.request(endpoint)
    assert.equal(guest.status, 401)
    const privateList = await member.request(privateEndpoint)
    assert.equal(privateList.status, 404)
    const privatePost = await member.request(privateEndpoint, 'POST', { content: 'Privé' })
    assert.equal(privatePost.status, 404)
    const blank = await member.request(endpoint, 'POST', { content: ' ' })
    assert.equal(blank.status, 422)
    const withoutCsrf = await member.request(endpoint, 'POST', { content: 'Sans CSRF' }, false)
    assert.equal(withoutCsrf.status, 419)
    const posted = await member.request(endpoint, 'POST', { content: ' Un commentaire ' })
    assert.equal(posted.status, 201, await posted.clone().text())
    const comment = (await posted.json()) as { id: string; content: string }
    assert.equal(comment.content, 'Un commentaire')
    const listed = await owner.request(endpoint)
    const list = (await listed.json()) as { comments: { id: string; isMine: boolean }[] }
    assert.equal(list.comments[0].id, comment.id)
    assert.isFalse(list.comments[0].isMine)
    const url = endpoint + '/' + comment.id
    const editByOther = await owner.request(url, 'PATCH', { content: 'Autre membre' })
    assert.equal(editByOther.status, 404)
    const deleteByOther = await owner.request(url, 'DELETE', {})
    assert.equal(deleteByOther.status, 404)
    const edited = await member.request(url, 'PATCH', { content: 'Corrigé' })
    assert.equal(edited.status, 204)
    const reread = await member.request(endpoint)
    assert.equal(
      ((await reread.json()) as { comments: { content: string }[] }).comments[0].content,
      'Corrigé'
    )
    const deleted = await member.request(url, 'DELETE', {})
    assert.equal(deleted.status, 204)
    const after = await member.request(endpoint)
    assert.deepEqual(((await after.json()) as { comments: unknown[] }).comments, [])
  })

  test('keeps existing notes, creates and reuses categories, and persists edits after reread', async ({
    assert,
  }) => {
    const edit = await editor.request(path, 'PATCH', {
      ...authPayload,
      personIds: [person.id],
      newPeople: ['Nouvelle personne'],
      newCategory: 'Réactions',
      region: 'guyane',
    })
    assert.equal(edit.status, 200, await edit.clone().text())
    const data = (await edit.json()) as {
      title: string
      region: string | null
      persons: { id: string }[]
      categories: { id: string; name: string }[]
      categoryOptions: { id: string }[]
    }
    assert.equal(data.title, authPayload.title)
    assert.equal(data.region, 'guyane')
    assert.lengthOf(data.persons, 2)
    assert.equal(data.categories[0].name, 'Réactions')
    assert.equal(data.categoryOptions[0].id, data.categories[0].id)

    const reread = await editor.request(path)
    assert.deepEqual(await reread.json(), data)
    const notes = await db
      .from('video_persons')
      .where('video_id', ownedVideo.id)
      .where('person_id', person.id)
      .first()
    assert.equal(notes.notes, 'Notes existantes')

    for (const query of ['Nouvelle personne', 'Réactions']) {
      const search = await member.request('/api/v1/search?' + new URLSearchParams({ q: query }))
      assert.equal(search.status, 200)
      const results = (await search.json()) as { data: { id: string }[] }
      assert.deepEqual(
        results.data.map(({ id }) => id),
        [ownedVideo.id]
      )
    }

    const invalid = await editor.request(path, 'PATCH', {
      ...authPayload,
      personIds: [randomUUID()],
    })
    const invalidTerritory = await editor.request(path, 'PATCH', {
      ...authPayload,
      region: 'inconnu',
    })
    assert.equal(invalidTerritory.status, 422)
    const afterInvalid = await editor.request(path)
    assert.equal(invalid.status, 422)
    assert.deepEqual(await afterInvalid.json(), data)

    const replay = await editor.request(path, 'PATCH', {
      ...authPayload,
      personIds: [person.id],
      newPeople: ['nouvelle personne'],
      newCategory: 'réactions',
    })
    assert.equal(replay.status, 200)
    assert.deepEqual(await replay.json(), data)

    const addCategory = await editor.request(path, 'PATCH', {
      ...authPayload,
      title: '',
      personIds: data.persons.map(({ id }) => id),
      categoryIds: data.categories.map(({ id }) => id),
      newCategory: 'vendredi',
    })
    assert.equal(addCategory.status, 200, await addCategory.clone().text())
    const updated = (await addCategory.json()) as { categories: { name: string }[] }
    assert.deepEqual(updated.categories.map(({ name }) => name).sort(), ['Réactions', 'vendredi'])

    const remove = await owner.request(path, 'PATCH', {
      ...authPayload,
      title: '',
      region: null,
      categoryIds: [],
    })
    assert.equal(remove.status, 200, await remove.clone().text())
    const removed = (await remove.json()) as {
      title: string
      persons: unknown[]
      categories: unknown[]
    }
    assert.equal(removed.title, '')
    assert.lengthOf(removed.persons, 0)
    assert.lengthOf(removed.categories, 0)
    const ownerId = ownedVideo.userId
    await ownedVideo.refresh()
    assert.equal(ownedVideo.userId, ownerId)
    assert.isNull(ownedVideo.region)
    assert.isTrue(ownedVideo.isPublished)
    assert.equal(ownedVideo.filePath, 'videos/fixture.mp4')
  })

  test('saves several new categories together and rejects invalid batches atomically', async ({
    assert,
    cleanup,
  }) => {
    const video = await Video.create({
      userId: ownedVideo.userId,
      title: 'Catégories multiples',
      filePath: 'videos/categories.mp4',
      uploadDate: DateTime.now(),
      isPublished: true,
    })
    cleanup(() => video.delete())
    const endpoint = '/api/v1/videos/' + video.id + '/details'
    const retained = await Category.create({ name: 'Carnaval', slug: 'carnaval' })
    await Category.create({ name: 'Zéro activité', slug: 'zero-activite', isActive: false })
    const payload = { ...authPayload, categoryIds: [retained.id] }
    const initial = await owner.request(endpoint, 'PATCH', payload)
    assert.equal(initial.status, 200)
    const batch = { ...payload, newCategories: [' Famille ', 'Été', 'famille', 'E\u0301te\u0301'] }
    const denied = await owner.request(endpoint, 'PATCH', batch)
    assert.equal(denied.status, 403)

    const result = await editor.request(endpoint, 'PATCH', batch)
    assert.equal(result.status, 200, await result.clone().text())
    const saved = (await result.json()) as { categories: { id: string; name: string }[] }
    assert.isTrue(saved.categories.some(({ id }) => id === retained.id))
    const labels = saved.categories.map(({ name }) => name.toLowerCase()).sort()
    assert.deepEqual(labels, ['carnaval', 'famille', 'été'])
    const reread = await editor.request(endpoint)
    assert.deepEqual(await reread.json(), saved)

    const names = Array.from({ length: 20 }, (_, i) => 'Lot ' + i)
    const overflow = await editor.request(endpoint, 'PATCH', { ...payload, newCategories: names })
    assert.equal(overflow.status, 422)
    const inactive = await editor.request(endpoint, 'PATCH', {
      ...payload,
      newCategories: ['Avant refus', 'Zéro activité'],
    })
    assert.equal(inactive.status, 422)
    assert.isEmpty(await Category.query().whereIn('name', ['Avant refus', ...names]))
    const unchanged = await editor.request(endpoint)
    assert.deepEqual(await unchanged.json(), saved)
  })

  test('shared links survive login and associated videos exclude private and unrelated entries', async ({
    assert,
  }) => {
    const common = {
      userId: ownedVideo.userId,
      filePath: 'videos/associated.mp4',
      uploadDate: DateTime.now(),
      isPublished: true,
    }
    ownedVideo.region = 'guyane'
    await ownedVideo.save()
    await Video.create({ ...common, title: 'Privé', region: 'guyane', isPublished: false })
    await Video.create({ ...common, title: 'Autre territoire', region: 'martinique' })
    const related = await Video.create({ ...common, title: 'Associé', region: 'guyane' })
    const response = await member.request(path)
    assert.equal(response.status, 200)
    assert.deepEqual(((await response.json()) as { related: unknown[] }).related, [
      { id: related.id, title: 'Associé' },
    ])
    const share = '/m/' + ownedVideo.id
    const remixLink = await member.request(share + '?action=remix')
    assert.equal(
      remixLink.headers.get('location'),
      '/gallery?video=' + ownedVideo.id + '&action=remix'
    )
    for (const action of ['', '?action=remix']) {
      const recipient = new Session()
      const link = share + action
      const guest = await recipient.request(link)
      assert.equal(guest.headers.get('location'), '/login')
      await recipient.request('/login')
      const login = await recipient.request('/login', 'POST', {
        email: 'member@example.invalid',
        password,
      })
      assert.equal(login.headers.get('location'), link)
      const destination = await recipient.request(link)
      assert.equal(
        destination.headers.get('location'),
        '/gallery?video=' + ownedVideo.id + (action ? '&action=remix' : '')
      )
    }
  })
  test('profiles expose only visible videos and only the current member may edit their own profile', async ({
    assert,
  }) => {
    const endpoint = '/members/' + ownedVideo.userId
    const guest = await new Session().request(endpoint)
    assert.equal(guest.headers.get('location'), '/login')
    const edit = await owner.request('/profile', 'PATCH', {
      displayName: 'Nom affiché',
      bio: 'Ma bio',
    })
    assert.equal(edit.headers.get('location'), '/profile')
    const otherEdit = await member.request(endpoint, 'PATCH', { displayName: 'Intrus' })
    assert.equal(otherEdit.status, 404)
    type Props = {
      member: { name: string; bio: string; email?: string }
      own: boolean
      stats: { videos: number }
      videos: { id: string }[]
    }
    const read = async (session: Session, url: string) => {
      const res = await session.request(url, 'GET', undefined, true, true)
      assert.equal(res.status, 200, await res.clone().text())
      return ((await res.json()) as { props: Props }).props
    }
    const mine = await read(owner, '/profile')
    const theirs = await read(member, endpoint)
    assert.isTrue(mine.own)
    assert.isTrue(mine.videos.some((v) => v.id === privateVideo.id))
    assert.isFalse(theirs.own)
    assert.isFalse(theirs.videos.some((v) => v.id === privateVideo.id))
    assert.equal(theirs.member.name, 'Nom affiché')
    assert.equal(theirs.member.bio, 'Ma bio')
    assert.notProperty(theirs.member, 'email')
    assert.isBelow(theirs.stats.videos, mine.stats.videos)
  })

  test('follow is idempotent, the lists reflect subscriptions and unfollow only affects the actor', async ({
    assert,
  }) => {
    const endpoint = '/members/' + ownedVideo.userId
    const url = endpoint + '/follow'
    const selfFollow = await owner.request(url, 'POST', {})
    assert.equal(selfFollow.status, 400)
    for (let i = 0; i < 2; i++) {
      const follow = await member.request(url, 'POST', {})
      assert.equal(follow.headers.get('location'), endpoint)
    }
    await editor.request(url, 'DELETE', {})
    const subscribers = async () => {
      const response = await owner.request(endpoint + '/followers', 'GET', undefined, true, true)
      assert.equal(response.status, 200)
      const data = (await response.json()) as { props: { members: { id: string; name: string }[] } }
      return data.props.members
    }
    const rows = await subscribers()
    assert.lengthOf(rows, 1)
    const profile = await member.request(
      '/members/' + rows[0].id + '/following',
      'GET',
      undefined,
      true,
      true
    )
    assert.deepEqual(
      ((await profile.json()) as { props: { members: { id: string }[] } }).props.members.map(
        (m) => m.id
      ),
      [ownedVideo.userId]
    )
    const unfollow = await member.request(url, 'DELETE', {})
    assert.equal(unfollow.headers.get('location'), endpoint)
    assert.lengthOf(await subscribers(), 0)
  })

  test('playlists support replay, edits and removal with owner-only access', async ({ assert }) => {
    const input = { name: 'Ma liste', description: 'À revoir' }
    const create = await owner.request('/playlists', 'POST', input)
    const playlistPath = create.headers.get('location')!
    assert.match(playlistPath, /^\/playlists\/[a-f0-9-]{36}$/)
    const url = playlistPath + '/videos/' + ownedVideo.id
    for (let i = 0; i < 2; i++) {
      const addVideo = await owner.request(url, 'POST', {})
      assert.equal(addVideo.headers.get('location'), playlistPath)
    }
    const otherRead = await member.request(playlistPath)
    assert.equal(otherRead.status, 404)
    const otherRemoval = await member.request(url, 'DELETE', {})
    assert.equal(otherRemoval.status, 404)
    const privateAddition = await member.request('/playlists?add=' + privateVideo.id)
    assert.equal(privateAddition.status, 404)
    await owner.request(playlistPath, 'PATCH', { name: 'Renommée', description: '' })
    const read = async () => {
      const res = await owner.request(playlistPath, 'GET', undefined, true, true)
      assert.equal(res.status, 200)
      return ((await res.json()) as { props: { list: { name: string }; videos: { id: string }[] } })
        .props
    }
    const result = await read()
    assert.equal(result.list.name, 'Renommée')
    assert.deepEqual(
      result.videos.map((v) => v.id),
      [ownedVideo.id]
    )
    await owner.request(url, 'DELETE', {})
    const afterRemoval = await read()
    assert.lengthOf(afterRemoval.videos, 0)
    await owner.request(playlistPath, 'DELETE', {})
    const afterDeletion = await owner.request(playlistPath)
    assert.equal(afterDeletion.status, 404)
  })
  test('filters gallery results and keeps individual search history private', async ({
    assert,
  }) => {
    const history = '/api/v1/search/history'
    const catalog = '/api/v1/search'
    const readHistory = async (session: Session) => {
      const response = await session.request(history)
      return (await response.json()) as { recent: string[]; trending: string[] }
    }
    const results = async (query: string) => {
      const response = await member.request(catalog + query)
      return (await response.json()) as { data: { id: string }[] }
    }
    const guest = await new Session().request(history)
    assert.equal(guest.status, 401)
    const withoutCsrf = await member.request(history, 'POST', { term: 'secret' }, false)
    assert.equal(withoutCsrf.status, 419)
    const invalidDate = await member.request(catalog + '?since=2026-02-30')
    assert.equal(invalidDate.status, 400)
    const invalidViews = await member.request(catalog + '?minViews=-1')
    assert.equal(invalidViews.status, 400)
    await ownedVideo.merge({ viewCount: 42, region: 'guyane' }).save()
    const filters = '?region=guyane&minViews=42&since=2020-01-01&sortBy=views'
    const first = await results(filters)
    assert.include(
      first.data.map((v: { id: string }) => v.id),
      ownedVideo.id
    )
    const empty = await results(filters.replace('42', '43'))
    assert.notInclude(
      empty.data.map((v: { id: string }) => v.id),
      ownedVideo.id
    )
    const term = 'Expression personnelle'
    await owner.request(history, 'POST', { term })
    await owner.request(history, 'POST', { term })
    const ownerHistory = await readHistory(owner)
    assert.deepEqual(ownerHistory.recent, [term.toLowerCase()])
    const memberHistory = await readHistory(member)
    assert.deepEqual(memberHistory.recent, [])
    // A published catalog label may trend; shared free text never does.
    const categoryId = randomUUID()
    await db
      .table('categories')
      .insert({ id: categoryId, name: 'Collection test', slug: categoryId, created_at: new Date() })
    await db.table('video_categories').insert({
      id: randomUUID(),
      video_id: ownedVideo.id,
      category_id: categoryId,
      created_at: new Date(),
    })
    for (const session of [owner, member]) {
      await session.request(history, 'POST', { term: 'Collection test' })
      await session.request(history, 'POST', { term })
    }
    const popular = await readHistory(editor)
    assert.deepEqual(popular.trending, ['Collection test'])
    assert.deepEqual(popular.recent, [])
    const clearHistory = await owner.request(history, 'DELETE', {})
    assert.equal(clearHistory.status, 204)
    const clearedHistory = await readHistory(owner)
    assert.deepEqual(clearedHistory.recent, [])
    const retainedHistory = await readHistory(member)
    assert.include(retainedHistory.recent, term.toLowerCase())
  })

  test('members report published videos and a designated reviewer handles the queue', async ({
    assert,
  }) => {
    const endpoint = '/api/v1/videos/' + ownedVideo.id + '/reports'
    const payload = { reason: 'spam', description: 'Signalement de recette' }
    const guest = await new Session().request(endpoint, 'POST', payload)
    assert.equal(guest.status, 419)
    const privateReport = await member.request(
      '/api/v1/videos/' + privateVideo.id + '/reports',
      'POST',
      payload
    )
    assert.equal(privateReport.status, 404)
    const invalidReason = await member.request(endpoint, 'POST', { reason: 'unknown' })
    assert.equal(invalidReason.status, 422)
    const firstReport = await member.request(endpoint, 'POST', payload)
    assert.equal(firstReport.status, 201)
    const repeatedReport = await member.request(endpoint, 'POST', payload)
    assert.equal(repeatedReport.status, 200)
    const secondReport = await owner.request(endpoint, 'POST', payload)
    assert.equal(secondReport.status, 201)
    const row = await db.from('reports').where('video_id', ownedVideo.id).firstOrFail()
    const deniedQueue = await member.request('/moderation')
    assert.equal(deniedQueue.status, 403)
    const deniedReview = await member.request('/moderation/' + row.id, 'PATCH', {
      status: 'resolved',
    })
    assert.equal(deniedReview.status, 403)
    const reviewer = await User.findByOrFail('email', 'editor@example.invalid')
    await reviewer.merge({ canReviewReports: true }).save()
    const result = await editor.request('/moderation', 'GET', undefined, true, true)
    assert.equal(result.status, 200)
    const page = (await result.json()) as { props: { entries: { reporters: number }[] } }
    assert.deepEqual(
      page.props.entries.map((r) => r.reporters),
      [2, 2]
    )
    const resolution = await editor.request('/moderation/' + row.id, 'PATCH', {
      status: 'resolved',
    })
    assert.equal(resolution.headers.get('location'), '/moderation')
    const reviewed = await db.from('reports').where('id', row.id).firstOrFail()
    assert.equal(reviewed.admin_id, reviewer.id)
    await editor.request('/moderation/' + row.id, 'PATCH', { status: 'dismissed' })
    const afterDismissal = await db.from('reports').where('id', row.id).firstOrFail()
    assert.equal(afterDismissal.status, 'resolved')
  })

  test('watch-later entries are private, idempotent, and filtered by current video visibility', async ({
    assert,
  }) => {
    const url = '/api/v1/videos/' + ownedVideo.id + '/bookmark'
    const saved = async (s: Session) => {
      const res = await s.request('/saved', 'GET', undefined, true, true)
      assert.equal(res.status, 200)
      return ((await res.json()) as { props: { videos: { id: string }[] } }).props.videos.map(
        (v) => v.id
      )
    }
    const withoutCsrf = await member.request(url, 'PUT', {}, false)
    assert.equal(withoutCsrf.status, 419)
    const privateBookmark = await member.request(
      '/api/v1/videos/' + privateVideo.id + '/bookmark',
      'PUT',
      {}
    )
    assert.equal(privateBookmark.status, 404)
    const bookmark = await member.request(url, 'PUT', {})
    assert.equal(bookmark.status, 200)
    await member.request(url, 'PUT', {})
    assert.deepEqual(await saved(member), [ownedVideo.id])
    assert.deepEqual(await saved(owner), [])
    await ownedVideo.merge({ isPublished: false }).save()
    assert.deepEqual(await saved(member), [])
    await ownedVideo.merge({ isPublished: true }).save()
    await owner.request(url, 'DELETE', {})
    assert.deepEqual(await saved(member), [ownedVideo.id])
    await member.request(url, 'DELETE', {})
    assert.deepEqual(await saved(member), [])
  })

  test('account settings require the current password and preserve anonymous shared videos', async ({
    assert,
  }) => {
    const user = await User.create({
      email: randomUUID() + '@example.invalid',
      fullName: 'Ancien auteur',
      password,
    })
    const session = new Session()
    await session.login(user)
    const fields = {
      userId: user.id,
      title: 'Archive',
      filePath: 'qa/archive.mp4',
      uploadDate: DateTime.now(),
      skipAutoTranscription: true,
    }
    const shared = await Video.create({ ...fields, isPublished: true })
    const draft = await Video.create({ ...fields, isPublished: false })
    const prefs = { emailNotifications: false, allowComments: false }
    const withoutCsrf = await session.request('/settings/preferences', 'PATCH', prefs, false)
    assert.equal(withoutCsrf.status, 419)
    const preferences = await session.request('/settings/preferences', 'PATCH', prefs)
    assert.equal(preferences.status, 204)
    const saved = await db.from('user_settings').where('user_id', user.id).firstOrFail()
    assert.isFalse(saved.email_notifications)
    const disabledComment = await member.request(
      '/api/v1/videos/' + shared.id + '/comments',
      'POST',
      {
        content: 'Commentaire',
      }
    )
    assert.equal(disabledComment.status, 403)
    const newPass = randomUUID()
    const credentials = {
      currentPassword: password,
      password: newPass,
      passwordConfirmation: newPass,
    }
    const incorrectPassword = await session.request('/settings/password', 'PATCH', {
      ...credentials,
      currentPassword: 'incorrect',
    })
    assert.equal(incorrectPassword.status, 422)
    const changedPassword = await session.request('/settings/password', 'PATCH', credentials)
    assert.equal(changedPassword.status, 204)
    const endpoint = '/settings/account'
    const oldPassword = await session.request(endpoint, 'DELETE', {
      currentPassword: password,
      confirmed: true,
    })
    assert.equal(oldPassword.status, 422)
    const unconfirmed = await session.request(endpoint, 'DELETE', {
      currentPassword: newPass,
      confirmed: false,
    })
    assert.equal(unconfirmed.status, 422)
    const deleteWithoutCsrf = await session.request(
      endpoint,
      'DELETE',
      { currentPassword: newPass, confirmed: true },
      false
    )
    assert.equal(deleteWithoutCsrf.status, 419)
    assert.isNotNull(await User.find(user.id))
    const deletion = await session.request(endpoint, 'DELETE', {
      currentPassword: newPass,
      confirmed: true,
    })
    assert.equal(deletion.status, 204)
    assert.isNull(await User.find(user.id))
    assert.isNull(await db.from('user_settings').where('user_id', user.id).first())
    await shared.refresh()
    await draft.refresh()
    assert.isNull(shared.userId)
    assert.isTrue(shared.isPublished)
    assert.isNull(draft.userId)
    assert.isFalse(draft.isPublished)
    const deletedProfile = await member.request('/members/' + user.id)
    assert.equal(deletedProfile.status, 404)
    const publicDetails = await member.request('/api/v1/videos/' + shared.id + '/details')
    assert.equal(publicDetails.status, 200)
    const draftDetails = await member.request('/api/v1/videos/' + draft.id + '/details')
    assert.equal(draftDetails.status, 404)
    const deniedDeletion = await member.request('/videos/' + shared.id, 'DELETE', {})
    assert.equal(deniedDeletion.status, 403)
    const expiredSession = await session.request('/api/v1/videos/' + shared.id + '/details')
    assert.equal(expiredSession.status, 401)
  })

  test('updates the video like and its counter together and refuses an unprotected write', async ({
    assert,
  }) => {
    const endpoint = '/api/v1/videos/' + ownedVideo.id + '/like'
    const withoutCsrf = await member.request(endpoint, 'POST', {}, false)
    assert.equal(withoutCsrf.status, 419)
    const privateLike = await member.request(
      '/api/v1/videos/' + privateVideo.id + '/like',
      'POST',
      {}
    )
    assert.equal(privateLike.status, 404)
    await ownedVideo.refresh()
    const before = ownedVideo.likeCount
    const results = await Promise.all([
      member.request(endpoint, 'POST', {}),
      owner.request(endpoint, 'POST', {}),
    ])
    assert.deepEqual(
      results.map((r) => r.status),
      [200, 200]
    )
    await ownedVideo.refresh()
    assert.equal(ownedVideo.likeCount, before + 2)
    const removed = await member.request(endpoint, 'POST', {})
    assert.deepEqual(await removed.json(), { success: true, isLiked: false, likeCount: before + 1 })
    await owner.request(endpoint, 'POST', {})
  })

  test('collection isolates drafts, remix identity and favorites from watch-later entries', async ({
    assert,
  }) => {
    const creator = await User.create({ email: randomUUID() + '@example.invalid', password })
    const viewer = await User.create({ email: randomUUID() + '@example.invalid', password })
    const mine = new Session()
    const other = new Session()
    await mine.login(creator)
    await other.login(viewer)
    const collection = async (session: Session) => {
      const response = await session.request('/dashboard', 'GET', undefined, true, true)
      assert.equal(response.status, 200)
      assert.include(response.headers.get('cache-control') ?? '', 'no-store')
      return (
        (await response.json()) as {
          props: {
            videos: { id: string; isRemix: boolean; isPublished: boolean }[]
            likedVideos: { id: string }[]
            stats: { videos: number }
          }
        }
      ).props
    }
    const guest = await new Session().request('/dashboard')
    assert.equal(guest.headers.get('location'), '/login')
    const initialCollection = await collection(mine)
    assert.isEmpty(initialCollection.videos)
    const common = {
      userId: creator.id,
      filePath: 'videos/fixture.mp4',
      uploadDate: DateTime.now(),
      skipAutoTranscription: true,
    }
    const original = await Video.create({ ...common, title: 'Source', isPublished: true })
    const remix = await Video.create({
      ...common,
      title: 'Remix privé',
      isPublished: false,
      remixedFromVideoId: original.id,
      viewCount: 3,
      likeCount: 1,
    })
    const list = await collection(mine)
    assert.equal(list.stats.videos, 2)
    const profile = await mine.request('/profile', 'GET', undefined, true, true)
    assert.deepEqual(((await profile.json()) as { props: { stats: object } }).props.stats, {
      videos: 2,
      views: 3,
      likes: 1,
    })
    const visible = await other.request('/members/' + creator.id, 'GET', undefined, true, true)
    assert.deepEqual(((await visible.json()) as { props: { stats: object } }).props.stats, {
      videos: 1,
      views: 0,
      likes: 0,
    })
    assert.isTrue(list.videos.find((video) => video.id === remix.id)?.isRemix)
    assert.isFalse(list.videos.find((video) => video.id === original.id)?.isRemix)
    assert.notProperty(list.videos[0], 'remixedFromVideoId')
    const otherCollection = await collection(other)
    assert.isEmpty(otherCollection.videos)
    const endpoint = '/api/v1/videos/' + original.id
    const bookmark = await other.request(endpoint + '/bookmark', 'PUT', {})
    assert.equal(bookmark.status, 200)
    const afterBookmark = await collection(other)
    assert.isEmpty(afterBookmark.likedVideos)
    const like = await other.request(endpoint + '/like', 'POST', {})
    assert.equal(like.status, 200)
    const afterLike = await collection(other)
    assert.deepEqual(
      afterLike.likedVideos.map((video) => video.id),
      [original.id]
    )
    const creatorCollection = await collection(mine)
    assert.isEmpty(creatorCollection.likedVideos)
    await original.merge({ isPublished: false }).save()
    const afterUnpublishing = await collection(other)
    assert.isEmpty(afterUnpublishing.likedVideos)
    const hiddenDetails = await other.request(endpoint + '/details')
    assert.equal(hiddenDetails.status, 404)
    const gallery = await other.request('/gallery', 'GET', undefined, true, true)
    assert.equal(gallery.status, 200)
    assert.notInclude(await gallery.text(), original.id)
  })

  test('members can create one searchable transcript without inventing timestamps', async ({
    assert,
    cleanup,
  }) => {
    const contributor = await User.create({ email: randomUUID() + '@example.invalid', password })
    const session = new Session()
    await session.login(contributor)
    const video = await Video.create({
      userId: ownedVideo.userId,
      title: 'Vidéo sans transcription',
      filePath: 'videos/' + randomUUID() + '.mp4',
      uploadDate: DateTime.now(),
      durationSeconds: 12,
      skipAutoTranscription: true,
      isPublished: true,
    })
    cleanup(() => video.delete())
    const base = '/api/v1/videos/' + video.id
    const endpoint = base + '/transcription'
    const details = await session.request(base + '/details')
    const { mediaVersion } = (await details.json()) as { mediaVersion: string }
    const text = 'An ka chèché zanmann !'
    const payload = { text, mediaVersion }
    const submit = (value: string) => session.request(endpoint, 'POST', { ...payload, text: value })
    const unsafe = await session.request(endpoint, 'POST', payload, false)
    assert.equal(unsafe.status, 419)
    const hidden = '/api/v1/videos/' + privateVideo.id + '/transcription'
    const denied = await session.request(hidden, 'POST', payload)
    assert.equal(denied.status, 404)
    const stale = await session.request(endpoint, 'POST', { text, mediaVersion: '0'.repeat(64) })
    assert.equal(stale.status, 409)
    const empty = await submit('   ')
    assert.equal(empty.status, 422)

    type Transcript = {
      text: string
      revisionNumber: number
      segments: unknown[]
      correctedByUserId: string
    }
    const created = await submit(text)
    assert.equal(created.status, 201)
    const { data } = (await created.json()) as { data: Transcript }
    assert.equal(data.correctedByUserId, contributor.id)
    const [replay, conflict] = await Promise.all([submit(text), submit('Autre version')])
    assert.equal(replay.status, 200)
    assert.equal(conflict.status, 409)
    const read = async () => {
      const current = await owner.request(endpoint)
      assert.equal(current.status, 200)
      return ((await current.json()) as { data: Transcript }).data
    }
    const first = await read()
    assert.equal(first.text, text)
    assert.equal(first.revisionNumber, 1)
    assert.deepEqual(first.segments, [])
    assert.lengthOf(await db.from('video_transcriptions').where('video_id', video.id), 1)

    const search = await owner.request('/api/v1/search?q=zanmann')
    assert.equal(search.status, 200)
    const results = (await search.json()) as { data: { id: string; match: unknown }[] }
    const hit = results.data.find((item) => item.id === video.id)
    assert.deepEqual(hit?.match, { text, startMs: null })
    const correction = await session.request(endpoint + '/correct', 'POST', { text: 'Corrigée' })
    assert.include([302, 303], correction.status)
    const updated = await read()
    assert.equal(updated.revisionNumber, 2)
    assert.equal(updated.text, 'Corrigée')
  })

  test('a draft owner can fill an empty or failed transcript without publishing the video', async ({
    assert,
    cleanup,
  }) => {
    for (const status of ['failed', 'auto_generated']) {
      const video = await Video.create({
        userId: ownedVideo.userId,
        title: 'Brouillon à transcrire',
        filePath: 'videos/' + randomUUID() + '.mp4',
        uploadDate: DateTime.now(),
        skipAutoTranscription: false,
        isPublished: false,
      })
      cleanup(() => video.delete())
      const base = '/api/v1/videos/' + video.id
      const endpoint = base + '/transcription'
      const details = await owner.request(base + '/details')
      const { mediaVersion } = (await details.json()) as { mediaVersion: string }
      const payload = { mediaVersion, text: 'Mi sa man di’w.' }
      const pending = await owner.request(endpoint, 'POST', payload)
      assert.equal(pending.status, 409)
      await db.table('video_transcriptions').insert({
        id: randomUUID(),
        video_id: video.id,
        status,
        transcription_text: '',
        created_at: new Date(),
        generated_at: new Date(),
      })
      const before = await owner.request(endpoint)
      const info = (await before.json()) as { data: { canAdd: boolean } }
      assert.isTrue(info.data.canAdd)
      const saved = await owner.request(endpoint, 'POST', payload)
      assert.equal(saved.status, 201)
      const revisions = await db
        .from('video_transcriptions')
        .where('video_id', video.id)
        .orderBy('revision_number')
      assert.lengthOf(revisions, 2)
      assert.isFalse(revisions[0].is_current)
      assert.isTrue(revisions[1].is_current)
      assert.equal(revisions[1].transcription_text, payload.text)
      assert.equal(revisions[1].points_awarded, 0)
      await video.refresh()
      assert.isFalse(video.isPublished)
      const denied = await member.request(endpoint)
      assert.equal(denied.status, 404)
    }
  })

  test('member activity notifies its recipient once and keeps the two correction channels independent', async ({
    assert,
  }) => {
    const author = await User.create({ email: randomUUID() + '@example.invalid', password })
    const authorSession = new Session()
    await authorSession.login(author)
    const video = await Video.create({
      userId: author.id,
      title: 'Titre confidentiel',
      filePath: 'qa/notify.mp4',
      isPublished: true,
      uploadDate: DateTime.now(),
      skipAutoTranscription: true,
    })
    await db.table('video_transcriptions').insert({
      id: randomUUID(),
      video_id: video.id,
      transcription_text: 'Initial',
      generated_at: new Date(),
      created_at: new Date(),
    })
    const rows = () => db.from('notifications').where('user_id', author.id).orderBy('created_at')
    const base = '/api/v1/videos/' + video.id
    const follow = '/members/' + author.id + '/follow'
    const correct = (s: Session, text: string) =>
      s.request(base + '/transcription/correct', 'POST', { text })
    const entries = () =>
      db
        .from('correction_digest_entries as entry')
        .join('correction_digests as digest', 'digest.id', 'entry.digest_id')
        .where('digest.user_id', author.id)
        .select('entry.revision_id')

    for (let i = 0; i < 2; i++) await member.request(follow, 'POST', {})
    await member.request(follow, 'DELETE', {})
    await member.request(follow, 'POST', {})
    for (let i = 0; i < 3; i++) {
      const like = await member.request(base + '/like', 'POST', {})
      assert.equal(like.status, 200)
    }
    const memberComment = await member.request(base + '/comments', 'POST', {
      content: 'Extrait privé',
    })
    assert.equal(memberComment.status, 201)
    const authorComment = await authorSession.request(base + '/comments', 'POST', {
      content: 'Mon commentaire',
    })
    assert.equal(authorComment.status, 201)
    const corrections = await Promise.all([
      correct(member, 'Corrigée'),
      correct(member, 'Corrigée'),
    ])
    assert.isTrue(corrections.every((r) => r.status === 302 || r.status === 303))
    await correct(authorSession, 'Correction personnelle')
    const notes = await rows()
    assert.deepEqual(notes.map((row) => row.type).sort(), [
      'comment',
      'correction',
      'follow',
      'like',
    ])
    assert.isTrue(
      notes.every(
        (row) =>
          row.actor_id !== author.id && !row.is_read && row.message === null && row.data === null
      )
    )
    assert.notInclude(JSON.stringify(notes), 'Extrait privé')
    assert.notInclude(JSON.stringify(notes), video.title)
    assert.lengthOf(await entries(), 1)

    await db.table('user_settings').insert({
      id: randomUUID(),
      user_id: author.id,
      email_notifications: true,
      in_app_notifications: false,
      created_at: new Date(),
    })
    await correct(member, 'E-mail seulement')
    assert.lengthOf(await rows(), 4)
    assert.lengthOf(await entries(), 2)
    await db
      .from('user_settings')
      .where('user_id', author.id)
      .update({ email_notifications: false, in_app_notifications: true })
    await correct(member, 'Application seulement')
    assert.lengthOf(await rows(), 5)
    assert.lengthOf(await entries(), 2)
    await video.merge({ isPublished: false }).save()
    const deniedCorrection = await correct(member, 'Correction refusée')
    assert.equal(deniedCorrection.status, 404)
    assert.lengthOf(await rows(), 5)
  })

  test('lineage exposes only connected, readable versions, separately from suggestions', async ({
    assert,
  }) => {
    const creator = await User.create({
      fullName: 'Crédit original',
      email: randomUUID() + '@example.invalid',
      password,
    })
    const fixture = {
      userId: ownedVideo.userId,
      filePath: 'videos/family.mp4',
      thumbnailPath: 'thumbnails/family.jpg',
      uploadDate: DateTime.now(),
      durationSeconds: 7,
      isPublished: true,
      region: 'martinique',
    }
    const root = await Video.create({ ...fixture, userId: creator.id, title: 'Racine' })
    const child = await Video.create({ ...fixture, title: 'A', remixedFromVideoId: root.id })
    const sibling = await Video.create({ ...fixture, title: 'B', remixedFromVideoId: root.id })
    const leaf = await Video.create({ ...fixture, title: 'A.1', remixedFromVideoId: child.id })
    const privateBranch = await Video.create({
      ...fixture,
      isPublished: false,
      title: 'Brouillon confidentiel',
      remixedFromVideoId: root.id,
    })
    const outside = await Video.create({ ...fixture, title: 'Suggestion' })
    const read = async (viewer: Session, video: Video) => {
      const result = await viewer.request('/api/v1/videos/' + video.id + '/details')
      assert.equal(result.status, 200, await result.clone().text())
      assert.include(result.headers.get('cache-control') ?? '', 'no-store')
      return (await result.json()) as {
        versions: VideoVersion[]
        source: { id: string; title: string } | null
        related: { id: string }[]
      }
    }
    const family = await read(member, leaf)
    assert.deepEqual(family.source, { id: child.id, title: child.title })
    assert.sameMembers(
      family.versions.map((v) => v.id),
      [root.id, child.id, sibling.id, leaf.id]
    )
    assert.deepEqual(family.versions[0].author, { id: creator.id, name: creator.fullName })
    assert.isFalse(family.versions[0].isRemix)
    const idx = family.versions.findIndex((v) => v.id === leaf.id)
    assert.equal(family.versions[idx - 1].id, child.id)
    assert.include(family.versions[idx], {
      depth: 2,
      parentId: child.id,
      durationSeconds: 7,
      isRemix: true,
      thumbnailPath: '/api/v1/videos/' + leaf.id + '/thumbnail',
    })
    assert.equal(family.versions[idx].author?.id, ownedVideo.userId)
    assert.notInclude(JSON.stringify(family), fixture.filePath)
    assert.notInclude(JSON.stringify(family), privateBranch.id)
    assert.notInclude(JSON.stringify(family), privateBranch.title)
    assert.include(
      family.related.map((v) => v.id),
      outside.id
    )
    assert.isFalse(family.related.some((v) => family.versions.some((row) => row.id === v.id)))
    const ownerFamily = await read(owner, root)
    assert.lengthOf(ownerFamily.versions, 5)
    for (const asset of ['details', 'media', 'thumbnail']) {
      const denied = await member.request('/api/v1/videos/' + privateBranch.id + '/' + asset)
      assert.equal(denied.status, 404)
    }

    const edit = await member.request(
      '/api/v1/videos/' + privateBranch.id + '/details',
      'PATCH',
      authPayload
    )
    assert.equal(edit.status, 404)
    await creator.delete()
    const afterCreatorDeletion = await read(member, leaf)
    assert.isNull(afterCreatorDeletion.versions[0].author)
    await root.merge({ isPublished: false, title: 'Original masqué' }).save()
    const hiddenRoot = await read(member, leaf)
    assert.deepEqual(hiddenRoot.source, { id: child.id, title: child.title })
    assert.deepEqual(
      hiddenRoot.versions.map((v) => v.id),
      [child.id, leaf.id]
    )
    assert.isNull(hiddenRoot.versions[0].parentId)
    assert.notInclude(JSON.stringify(hiddenRoot), root.id)
    assert.notInclude(JSON.stringify(hiddenRoot), root.title)
    await root.merge({ isPublished: true }).save()
    await child.merge({ isPublished: false, title: 'Source cachée' }).save()
    const cut = await read(member, leaf)
    assert.isNull(cut.source)
    assert.lengthOf(cut.versions, 1)
    assert.isNull(cut.versions[0].parentId)
    assert.notInclude(JSON.stringify(cut), child.id)
    assert.notInclude(JSON.stringify(cut), child.title)
    const visibleRoot = await read(member, root)
    assert.sameMembers(
      visibleRoot.versions.map((v) => v.id),
      [root.id, sibling.id]
    )
    const ownerLeaf = await read(owner, leaf)
    assert.equal(ownerLeaf.source?.id, child.id)

    await db.table('video_remixes').insert({
      id: randomUUID(),
      requester_id: ownedVideo.userId,
      source_video_id: child.id,
      video_id: leaf.id,
      idempotency_key: randomUUID(),
      fingerprint: randomUUID(),
      title: leaf.title,
      start_ms: 0,
      end_ms: 7000,
      status: 'ready',
      created_at: new Date(),
      updated_at: new Date(),
    })
    await child.delete()
    const orphan = await read(member, leaf)
    assert.isNull(orphan.source)
    assert.isTrue(orphan.versions[0].isRemix)
    assert.notInclude(JSON.stringify(orphan), child.id)
    await root.merge({ remixedFromVideoId: sibling.id }).save()
    const cycle = await read(member, root)
    assert.sameMembers(
      cycle.versions.map((v) => v.id),
      [root.id, sibling.id]
    )
    assert.isNull(cycle.versions[0].parentId)
  })
})
