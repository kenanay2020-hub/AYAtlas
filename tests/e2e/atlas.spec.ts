import { expect, test } from '@playwright/test';

const navigateTo = async (page: import('@playwright/test').Page, name: RegExp) => {
  await page.getByRole('button', { name: 'Toggle Navigation Sidebar' }).click();
  await page.getByRole('button', { name }).click();
};

test('fixture snapshot is visibly labelled and produces repository-derived metrics', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('DEMO DATA', { exact: true })).toBeVisible();
  await expect(page.getByText(/Phase:\s*24/)).toBeVisible();
  await navigateTo(page, /Health & Trust/i);
  await expect(page.getByText(/Files \(DEMO\)/)).toBeVisible();
});

test('health view exposes the formal calculated score rather than a fixed 98', async ({ page }) => {
  await page.goto('/');
  await navigateTo(page, /Health & Trust/i);
  const score = page.getByText(/Overall Trust Score:/);
  await expect(score).toBeVisible();
  await expect(score).not.toContainText('98 / 100');
});

test('constitutional query returns explicitly demo-grounded evidence', async ({ page }) => {
  await page.goto('/');
  await navigateTo(page, /Constitutional Query/i);
  const input = page.getByRole('textbox').first();
  await input.fill('BCIB nedir?');
  await page.getByRole('button', { name: /ask|query|sorgula|execute/i }).click();
  await expect(page.getByText(/DEMO_SUPPORTED/)).toBeVisible();
});
