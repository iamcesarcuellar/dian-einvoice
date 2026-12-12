import type { Page, Request, Route } from '@playwright/test'
import { t } from './messages'
import { expect, test } from './policy'

// The invoice editor's unsaved changes warning, when what the user writes could slip past it: before the editor's
// options (numbering, taxes and withholdings) are in, and while a save is on its way. The test holds each of those
// responses until it lets it go. In a new draft and in a saved one, what is written before the options are in counts as
// a change. A new draft opens at its own address once saved, so it takes no typing while the save is on its way. A
// saved draft does, and what is written meanwhile still counts as a change. The test deletes its draft at the end.
const DEMO = { email: 'demo@example.com', password: 'password', company: 'Demo Comercial SAS' }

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

test('the invoice editor counts what is written before its options are in and while a draft is saved', async ({ page }) => {
  const description = page.getByLabel(t('en', 'invoices.editor.lineDescription'), { exact: true })
  const notes = page.locator('#invoice-notes')
  const save = page.getByRole('button', { name: t('en', 'invoices.editor.saveDraft') })
  const question = page.getByRole('dialog', { name: t('en', 'unsaved.title') })

  /** Tries to leave the editor for the list of invoices: the editor asks first, and the test stays. */
  async function leaveAndStay(): Promise<void> {
    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: t('en', 'nav.invoices') }).click()
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: t('en', 'unsaved.stay') }).click()
    await expect(question).toBeHidden()
  }

  await test.step('sign in and work in Demo Comercial SAS', async () => {
    await page.goto('/login')
    await page.getByLabel('Email', { exact: true }).fill(DEMO.email)
    await page.getByLabel('Password', { exact: true }).fill(DEMO.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    const switcher = page.getByRole('button', { name: 'Switch company' })
    await switcher.click()
    await page.getByRole('menuitem', { name: new RegExp(DEMO.company) }).click()
    await expect(switcher).toContainText(DEMO.company)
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
    await page.getByRole('dialog', { name: t('en', 'invoices.editor.deleteTitle') }).getByRole('button', { name: t('en', 'common.delete') }).click()
    await expect(page).toHaveURL(/\/invoices$/)
  })
})
