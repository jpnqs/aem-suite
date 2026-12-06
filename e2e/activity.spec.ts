import { test, expect } from '@playwright/test'
import { apps, expectAppOpen, openApp } from './launchpad'

// Server Activity (role Operator): the summary of the server and the two tables of what runs right now.

test('shows the server, the limits and what runs right now', async ({ page }) => {
  await openApp(page, apps.activity)
  await expectAppOpen(page, apps.activity)
  for (const title of ['Right now', 'Limits and usage', 'Server']) await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(page.getByText('Memory (heap)')).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Live Subscriptions \(\d+\)$/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Running Test Runs \(\d+\)$/ })).toBeVisible()
  await expect(page.getByText(/^Updated /)).toBeVisible()
  // pausing stops the refresh and says so
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByText(/^Updated .* - paused$/)).toBeVisible()
})
