import { test, expect } from '@playwright/test'
import { apps, openApp, expectAppOpen, expectLoadError } from './launchpad'

// role Tester only: the tester apps work, the configuration and operations apps cannot load their service
test.use({ httpCredentials: { username: 'tester', password: 'tester' } })

test.describe('authorization (tester)', () => {
  for (const app of [apps.home, apps.testCases, apps.runs, apps.subscriber, apps.messages, apps.help]) {
    test(`opens ${app.title}`, async ({ page }) => {
      await openApp(page, app)
      await expectAppOpen(page, app)
    })
  }

  for (const app of [apps.brokers, apps.variables, apps.numberRanges, apps.cleanup, apps.auditLog, apps.activity]) {
    test(`cannot open ${app.title}`, async ({ page }) => {
      await openApp(page, app)
      await expectLoadError(page)
    })
  }

  test('the launchpad shows the tiles of the tester apps only', async ({ page }) => {
    await page.goto('/launchpad.html')
    for (const app of [apps.home, apps.testCases, apps.runs, apps.subscriber, apps.messages, apps.help]) await expect(page.getByText(app.title, { exact: true })).toBeVisible()
    for (const app of [apps.brokers, apps.variables, apps.numberRanges, apps.cleanup, apps.auditLog, apps.activity]) await expect(page.getByText(app.title, { exact: true })).toBeHidden()
  })

  test('admin service is forbidden', async ({ request }) => {
    expect((await request.get('/odata/v4/admin/Brokers')).status()).toBe(403)
  })
})

// Configurator and Operator: each includes Tester and sees one of the two admin groups
const ROLES = [
  {
    user: 'configurator',
    section: 'Configuration',
    otherSection: 'Operations',
    own: [apps.brokers, apps.variables, apps.numberRanges],
    other: [apps.cleanup, apps.auditLog, apps.activity]
  },
  {
    user: 'operator',
    section: 'Operations',
    otherSection: 'Configuration',
    own: [apps.cleanup, apps.auditLog, apps.activity],
    other: [apps.brokers, apps.variables, apps.numberRanges]
  }
]

for (const role of ROLES) {
  test.describe(`authorization (${role.user})`, () => {
    test.use({ httpCredentials: { username: role.user, password: role.user } })

    test('the launchpad shows the tester apps and the own group, not the other one', async ({ page }) => {
      await page.goto('/launchpad.html')
      for (const app of [apps.testCases, apps.runs, ...role.own]) await expect(page.getByText(app.title, { exact: true })).toBeVisible()
      for (const app of role.other) await expect(page.getByText(app.title, { exact: true })).toBeHidden()
    })

    test('home shows Testing and the own section', async ({ page }) => {
      await openApp(page, apps.home)
      await expect(page.getByRole('heading', { name: 'Testing' })).toBeVisible()
      await expect(page.getByRole('heading', { name: role.section })).toBeVisible()
      await expect(page.getByRole('heading', { name: role.otherSection })).toHaveCount(0)
    })

    test(`opens ${role.own[0].title}, cannot open ${role.other[0].title}`, async ({ page }) => {
      await openApp(page, role.own[0])
      await expectAppOpen(page, role.own[0])
      await openApp(page, role.other[0])
      await expectLoadError(page)
    })
  })
}
