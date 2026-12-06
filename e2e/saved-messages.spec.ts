import { test, expect } from '@playwright/test'
import { deleteAfterEach, uniqueName } from './cleanup'
import { apps, expectAppOpen, openApp } from './launchpad'

// Saved Messages: "Create Test Case" says what it made and offers to open it (app/messages/webapp/ext/MessageActions.js).

test.describe('saved messages', () => {
  const track = deleteAfterEach()

  test('Create Test Case offers to open the new test case', async ({ page, request }) => {
    const broker = (await (await request.get('/odata/v4/subscribe/Brokers?$select=ID&$top=1')).json()).value?.[0]?.ID as string | undefined
    const topic = uniqueName('e2e/saved').replace(/_/g, '/')
    const res = await request.post('/odata/v4/subscribe/ReceivedMessages', { data: { broker_ID: broker, source: 'e2e/>', sourceType: 'TOPIC', topic, payload: '{"saved":true}' } })
    expect(res.ok()).toBeTruthy()
    const { ID } = await res.json()
    track(`/odata/v4/subscribe/ReceivedMessages(${ID})`)

    await openApp(page, apps.messages)
    await expectAppOpen(page, apps.messages)
    // the app's loading placeholder blocks clicks until the table is ready, and the table may re-render once: retry until the selection sticks
    await expect(page.locator('.sapUiPlaceholder')).toHaveCount(0)
    const checkbox = page.getByRole('row').filter({ hasText: topic }).getByRole('checkbox')
    await expect(async () => {
      if ((await checkbox.getAttribute('aria-checked')) !== 'true') await checkbox.click()
      await expect(checkbox).toHaveAttribute('aria-checked', 'true', { timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Create Test Case' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(`Test case "${topic}" created.`)
    await dialog.getByRole('button', { name: 'Open Test Case' }).click()
    await expect(page).toHaveURL(/AEMSuiteTestCases-manage/)
    await expect(page.getByText('"saved": true').first()).toBeVisible()
    // clean up: the test case that was made
    const made = await (await request.get('/odata/v4/test/TestCases?$select=ID&$filter=' + encodeURIComponent(`topic eq '${topic}'`))).json()
    for (const { ID: id } of made.value) track(`/odata/v4/test/TestCases(ID=${id},IsActiveEntity=true)`)
  })
})
