import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { deleteAfterEach, uniqueName } from './cleanup'
import { testCaseUrl } from './launchpad'

// The sections of the test case object page (app/testcases/annotations.cds, manifest.json): Message, Payload,
// Variables, Run, Documentation (with the tags), Advanced (optional settings, user properties, versions) - and the
// Run section's settings, which the Run dialog starts with (srv/lib/testcases/run-defaults.ts).

test.describe('test case sections', () => {
  const track = deleteAfterEach()

  async function createTestCase(request: APIRequestContext, data: object): Promise<{ ID: string }> {
    const draft = await (await request.post('/odata/v4/test/TestCases', { data: { name: uniqueName('E2E_SECTIONS'), topic: 'e2e/sections', payload: '{}', ...data } })).json()
    const activated = await request.post(`/odata/v4/test/TestCases(ID=${draft.ID},IsActiveEntity=false)/TestService.draftActivate`, { data: {} })
    expect(activated.ok()).toBeTruthy()
    track(`/odata/v4/test/TestCases(ID=${draft.ID},IsActiveEntity=true)`)
    return draft
  }

  /** the sections in the navigation bar of the object page */
  const sectionTabs = (page: Page) => page.getByRole('navigation', { name: 'Sections navigation bar' }).getByRole('tab')
  /** shows a section: Fiori elements reads the data of a section once it is in view */
  const goTo = (page: Page, title: string) => sectionTabs(page).filter({ hasText: title }).click()

  test('come in the order Message, Payload, Variables, Run, Documentation, Advanced', async ({ page }) => {
    const tc = await createTestCase(page.request, { tags: 'smoke' })
    await page.goto(testCaseUrl(tc.ID))
    await expect(sectionTabs(page)).toHaveText(['Message', 'Payload', 'Variables', 'Run', 'Documentation', 'Advanced'])

    // the tags are part of the documentation
    await goTo(page, 'Documentation')
    const documentation = page.locator('[id$="CustomSection::documentation"]').first()
    await expect(documentation.locator('.aemTag')).toHaveText(['smoke'])
    await expect(documentation.getByText('No documentation yet.')).toBeVisible()

    // Advanced holds the optional settings, the user properties and the versions
    await goTo(page, 'Advanced')
    const advanced = page.locator('[id$="fe::FacetSection::AdvancedSection"]')
    for (const title of ['Optional settings', 'User Properties', 'Versions']) await expect(advanced.getByText(title, { exact: true }).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('sections.png'), fullPage: true })
  })

  test('the Run section sets what the Run dialog starts with', async ({ page }) => {
    const tc = await createTestCase(page.request, { defaultRepetitions: 3, defaultDelayMs: 200, defaultStopOnFailure: true })
    await page.goto(testCaseUrl(tc.ID))
    await goTo(page, 'Run')
    const run = page.locator('[id$="fe::FacetSection::RunSettings"]')
    await expect(run.getByText('Repetitions')).toBeVisible()
    await expect(run.getByText('3', { exact: true })).toBeVisible()
    await expect(run.getByText('Stop on First Failure')).toBeVisible()

    await page.getByRole('button', { name: 'Run…' }).click()
    const dialog = page.getByRole('dialog', { name: /^Run E2E_SECTIONS/ })
    // not the default: the advanced settings are open and show the values of the test case
    const [repetitions, delay] = await (async () => {
      const fields = dialog.getByRole('spinbutton')
      await expect(fields).toHaveCount(2)
      return fields.all()
    })()
    await expect(repetitions).toHaveValue('3')
    await expect(delay).toHaveValue('200')
    await expect(dialog.getByRole('checkbox', { name: 'Stop at the first failure' })).toBeChecked()
    await page.screenshot({ path: test.info().outputPath('run-defaults.png') })
  })
})
