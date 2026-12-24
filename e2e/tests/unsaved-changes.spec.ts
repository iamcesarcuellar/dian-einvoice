import type { Page, Request, Response, Route } from '@playwright/test'
import { t } from './messages'
import { expect, test } from './policy'

// The unsaved changes warning, "Leave without saving?", where what the user writes could slip past it.
const DEMO = { email: 'demo@example.com', password: 'password', company: 'Demo Comercial SAS', other: 'Demo Servicios SAS' }

/** Signs in as the demo user and works in Demo Comercial SAS. */
async function signIn(page: Page): Promise<void> {
  await page.goto('/login')
  await page.getByLabel('Email', { exact: true }).fill(DEMO.email)
  await page.getByLabel('Password', { exact: true }).fill(DEMO.password)
  await page.getByRole('button', { name: 'Sign in' }).click()

  const switcher = page.getByRole('button', { name: 'Switch company' })
  await switcher.click()
  await page.getByRole('menuitem', { name: new RegExp(DEMO.company) }).click()
  await expect(switcher).toContainText(DEMO.company)
}

/** A response held back, the request it answers, and the function that lets it go. */
interface Held {
  readonly request: Promise<Request>
  release(): void
}

/**
 * Holds back the responses to the requests with this method and path: each request reaches the API, and its response
 * reaches the page only once the test lets it go. From then on, they go straight through. The route stays: removing
 * it would let the browser send a held request again.
 */
async function hold(page: Page, method: string, path: string | RegExp): Promise<Held> {
  let letGo!: () => void
  const released = new Promise<void>((resolve) => {
    letGo = resolve
  })
  let arrived!: (request: Request) => void
  const request = new Promise<Request>((resolve) => {
    arrived = resolve
  })
  const matches = (url: URL): boolean => (typeof path === 'string' ? url.pathname === path : path.test(url.pathname))

  async function handler(route: Route): Promise<void> {
    if (route.request().method() !== method) {
      await route.fallback()

      return
    }

    arrived(route.request())
    const response = await route.fetch()
    await released
    await route.fulfill({ response })
  }

  await page.route(matches, handler)

  return { request, release: letGo }
}

// In the invoice editor: before the editor's options (numbering, taxes and withholdings) are in, and while a save is on
// its way. The test holds each of those responses until it lets it go. In a new draft and in a saved one, what is
// written before the options are in counts as a change. A new draft opens at its own address once saved, so it takes no
// typing while the save is on its way. A saved draft does, and what is written meanwhile still counts as a change. The
// test deletes its draft at the end.
test('the invoice editor counts what is written before its options are in and while a draft is saved', async ({ page }) => {
  const description = page.getByLabel(t('en', 'invoices.editor.lineDescription'), { exact: true })
  const notes = page.locator('#invoice-notes')
  const save = page.getByRole('button', { name: t('en', 'invoices.editor.saveDraft') })
  const question = page.getByRole('dialog', { name: t('en', 'unsaved.title') })

  /** Tries to leave the editor for the list of invoices: the editor asks first, and the test stays. */
  async function leaveAndStay(): Promise<void> {
    await page
      .getByRole('navigation', { name: 'breadcrumb' })
      .getByRole('link', { name: t('en', 'nav.invoices') })
      .click()
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: t('en', 'unsaved.stay') }).click()
    await expect(question).toBeHidden()
  }

  await test.step('sign in and work in Demo Comercial SAS', async () => {
    await signIn(page)
  })

  await test.step('a new draft: what is written before its options are in counts as a change', async () => {
    const options = await hold(page, 'GET', '/api/v1/number-templates')
    await page.goto('/invoices/new')
    await options.request
    await description.fill('Consulting, November')
    options.release()

    await expect(save).toBeEnabled()
    await expect(description).toHaveValue('Consulting, November')
    await leaveAndStay()
    await expect(page).toHaveURL(/\/invoices\/new$/)
  })

  let draft = ''

  await test.step('a new draft takes no typing while it is saved, then opens at its own address with what was sent', async () => {
    const saving = await hold(page, 'POST', '/api/v1/invoices')
    await save.click()
    await saving.request

    await expect(page.getByRole('button', { name: t('en', 'invoices.editor.savingDraft') })).toBeDisabled()
    await expect(description).toBeDisabled()
    await expect(notes).toBeDisabled()
    saving.release()

    await expect(page).toHaveURL(/\/invoices\/[0-9a-z]{26}$/i)
    await expect(question).toBeHidden()
    await expect(description).toHaveValue('Consulting, November')
    draft = page.url()
  })

  await test.step('a saved draft: what is written before its options are in counts as a change', async () => {
    const options = await hold(page, 'GET', '/api/v1/number-templates')
    await page.reload()
    await options.request
    await notes.fill('Delivered on site')
    options.release()

    await expect(save).toBeEnabled()
    await expect(notes).toHaveValue('Delivered on site')
    await leaveAndStay()
    await expect(page).toHaveURL(draft)
  })

  await test.step('a saved draft: what is written while it is saved counts as a change, and only what was sent is saved', async () => {
    const saving = await hold(page, 'PATCH', /^\/api\/v1\/invoices\/[0-9a-z]{26}$/i)
    await save.click()
    const sent = await saving.request
    await notes.fill('Delivered on site, Thursday')
    saving.release()

    await expect(page.getByText(t('en', 'invoices.editor.draftSaved'))).toBeVisible()
    await expect(save).toBeEnabled()
    expect((sent.postDataJSON() as { notes: string | null }).notes).toBe('Delivered on site')
    await expect(notes).toHaveValue('Delivered on site, Thursday')
    await leaveAndStay()
    await expect(page).toHaveURL(draft)
  })

  await test.step('delete the draft', async () => {
    await page.getByRole('button', { name: t('en', 'invoices.editor.deleteDraft') }).click()
    await page
      .getByRole('dialog', { name: t('en', 'invoices.editor.deleteTitle') })
      .getByRole('button', { name: t('en', 'common.delete') })
      .click()
    await expect(page).toHaveURL(/\/invoices$/)
  })
})

// Switching companies and signing out, with text that was not sent, in the invoice editor and on the company settings:
// each asks first, before anything changes. Keeping editing leaves the company, the session and the text as they were,
// and the next request still names the same company in X-Company-Id. Leaving asks once, and the app ends where it ended
// without the text: the other company's invoices, the other company's settings, the sign in. The test watches every
// request to the API. It saves nothing.
test('switching companies or signing out with unsent text asks first, before anything changes', async ({ page }) => {
  const question = page.getByRole('dialog', { name: t('en', 'unsaved.title') })
  // While the question is open, the page behind it is hidden from assistive technology, the switcher included.
  const switcher = page.getByRole('button', { name: t('en', 'companies.switcher.trigger'), includeHidden: true })
  const description = page.getByLabel(t('en', 'invoices.editor.lineDescription'), { exact: true })
  const name = page.locator('#settings-name')
  const address = page.locator('#settings-address')

  /** Every request to the API: its method, its path and the company it names in X-Company-Id. */
  const sent: Array<{ method: string; path: string; company: string | undefined }> = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())

    if (pathname.startsWith('/api/v1/')) {
      sent.push({ method: request.method(), path: pathname, company: request.headers()['x-company-id'] })
    }
  })

  /** The companies that the requests sent after the first this many named. */
  function companiesSince(count: number): Array<string | undefined> {
    return [...new Set(sent.slice(count).map((request) => request.company))]
  }

  function logouts(): typeof sent {
    return sent.filter((request) => request.method === 'POST' && request.path === '/api/v1/auth/logout')
  }

  /** The next request to this path, from now on. */
  function nextRequest(path: string, method = 'GET'): Promise<Request> {
    return page.waitForRequest((request) => request.method() === method && new URL(request.url()).pathname === path)
  }

  async function pickCompany(company: string): Promise<void> {
    await switcher.click()
    await page.getByRole('menuitem', { name: new RegExp(company) }).click()
  }

  async function signOut(): Promise<void> {
    await page.getByRole('button', { name: t('en', 'user.menu') }).click()
    await page.getByRole('menuitem', { name: t('en', 'user.logout') }).click()
  }

  async function answer(key: 'unsaved.stay' | 'unsaved.leave'): Promise<void> {
    await question.getByRole('button', { name: t('en', key) }).click()
    await expect(question).toBeHidden()
  }

  /** Searches the current company in the command palette, then closes it: the search's response. */
  async function search(): Promise<Response> {
    const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/api/v1/search')
    await page.getByRole('button', { name: t('en', 'palette.open') }).click()
    await page.getByPlaceholder(t('en', 'palette.placeholder')).fill('Demo')
    const answered = await response
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder(t('en', 'palette.placeholder'))).toBeHidden()

    return answered
  }

  let commerce: string | undefined
  let services: string | undefined

  await test.step('sign in and work in Demo Comercial SAS', async () => {
    await signIn(page)
  })

  await test.step('the invoice editor: switching companies asks first, and keeping editing changes nothing', async () => {
    await page.goto('/invoices/new')
    await expect(page.getByRole('button', { name: t('en', 'invoices.editor.saveDraft') })).toBeEnabled()
    const preview = nextRequest('/api/v1/invoices/preview', 'POST')
    await description.fill('Consulting, December')
    commerce = (await preview).headers()['x-company-id']
    expect(commerce, 'the company of the preview').toBeTruthy()

    const before = sent.length
    await pickCompany(DEMO.other)
    await expect(question).toBeVisible()
    await expect(switcher, 'the company, while it asks').toContainText(DEMO.company)
    await answer('unsaved.stay')

    await expect(page).toHaveURL(/\/invoices\/new$/)
    await expect(switcher).toContainText(DEMO.company)
    await expect(description).toHaveValue('Consulting, December')
    const next = nextRequest('/api/v1/invoices/preview', 'POST')
    await description.fill('Consulting, December and January')
    expect((await next).headers()['x-company-id'], 'the company of the next request').toBe(commerce)
    expect(companiesSince(before), 'the companies of the requests since the switch began').toEqual([commerce])
  })

  await test.step("the invoice editor: leaving asks once, then opens the other company's invoices", async () => {
    const list = nextRequest('/api/v1/invoices')
    await pickCompany(DEMO.other)
    await expect(question).toBeVisible()
    await expect(switcher, 'the company, while it asks').toContainText(DEMO.company)
    await answer('unsaved.leave')

    await expect(page).toHaveURL(/\/invoices$/)
    await expect(switcher).toContainText(DEMO.other)
    services = (await list).headers()['x-company-id']
    expect(services, 'the company of the next request').toBeTruthy()
    expect(services).not.toBe(commerce)
    await expect(question).toBeHidden()
  })

  await test.step('the company settings: switching companies asks first, and keeping editing changes nothing', async () => {
    await page.goto('/settings/company')
    await expect(name).toHaveValue(DEMO.other)
    await address.fill('Calle 33 # 65-20, office 301')

    const before = sent.length
    await pickCompany(DEMO.company)
    await expect(question).toBeVisible()
    await expect(switcher, 'the company, while it asks').toContainText(DEMO.other)
    await answer('unsaved.stay')

    await expect(page).toHaveURL(/\/settings\/company$/)
    await expect(switcher).toContainText(DEMO.other)
    await expect(name).toHaveValue(DEMO.other)
    await expect(address).toHaveValue('Calle 33 # 65-20, office 301')
    expect((await search()).request().headers()['x-company-id'], 'the company of the next request').toBe(services)
    expect(companiesSince(before), 'the companies of the requests since the switch began').toEqual([services])
  })

  await test.step("the company settings: leaving asks once, then shows the other company's settings", async () => {
    const loaded = nextRequest(`/api/v1/companies/${commerce}`)
    await pickCompany(DEMO.company)
    await expect(question).toBeVisible()
    await expect(switcher, 'the company, while it asks').toContainText(DEMO.other)
    await answer('unsaved.leave')

    await expect(page).toHaveURL(/\/settings\/company$/)
    await expect(switcher).toContainText(DEMO.company)
    await expect(name).toHaveValue(DEMO.company)
    expect((await loaded).headers()['x-company-id'], 'the company of the next request').toBe(commerce)
    await expect(question).toBeHidden()
  })

  await test.step('signing out asks first: keeping editing keeps the session, and leaving signs out once', async () => {
    await address.fill('Carrera 48 # 10-45, office 301')
    await signOut()
    await expect(question).toBeVisible()
    expect(logouts(), 'the sign out, while it asks').toEqual([])
    await answer('unsaved.stay')

    await expect(page).toHaveURL(/\/settings\/company$/)
    await expect(switcher).toContainText(DEMO.company)
    await expect(address).toHaveValue('Carrera 48 # 10-45, office 301')
    const next = await search()
    expect(next.status(), 'the next request, in the same session').toBe(200)
    expect(next.request().headers()['x-company-id'], 'the company of the next request').toBe(commerce)
    expect(logouts()).toEqual([])

    await signOut()
    await expect(question).toBeVisible()
    await answer('unsaved.leave')

    await expect(page).toHaveURL(/\/login/)
    await expect(question).toBeHidden()
    expect(logouts(), 'the sign out').toHaveLength(1)
  })
})
