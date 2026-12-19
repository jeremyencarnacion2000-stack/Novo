/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AppearancePage from '@/app/appearance/page'

jest.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ language: 'es' }),
}))

describe('Appearance', () => {
  it('combines the selected occasion and palette in the live outfit', async () => {
    const user = userEvent.setup()
    render(<AppearancePage />)

    expect(screen.getByRole('heading', { name: 'Apariencia' })).toBeVisible()
    expect(screen.getByText('Camiseta de algodón')).toBeVisible()
    expect(screen.getByText('Marfil')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Reunión' }))
    await user.click(screen.getByRole('button', { name: 'Fría' }))

    expect(screen.getByRole('button', { name: 'Reunión' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Fría' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Camisa de botones')).toBeVisible()
    expect(screen.getByText('Azul marino')).toBeVisible()
    expect(screen.queryByText('Marfil')).not.toBeInTheDocument()
  })
})
