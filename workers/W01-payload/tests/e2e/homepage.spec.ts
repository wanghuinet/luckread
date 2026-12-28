import { expect, test } from '@playwright/test'

test('renders the English-default Twitter Clone landing experience on LuckRead', async ({ page }) => {
  await page.goto('http://127.0.0.1:3000/')

  await expect(page).toHaveTitle(/LuckRead/)
  await expect(page.getByRole('heading', { level: 1, name: 'The World, Within Reach.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign up with email' })).toHaveAttribute('href', '/register')
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toHaveAttribute('href', '/login')
  await expect(page.getByRole('link', { name: 'Explore' })).toHaveAttribute('href', '/content')
})
