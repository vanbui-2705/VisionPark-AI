import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PricingSettings } from '../../src/modules/settings/PricingSettings'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('lets a price start at zero, clear, and save a new integer without a leading zero', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const path = String(url)
    if (path.endsWith('/pricing/customer-classes')) {
      return new Response(JSON.stringify([{ id: 'class-1', code: 'STANDARD', name: 'Tiêu chuẩn', discount_percent: 0, active: true }]))
    }
    if (path.endsWith('/pricing/versions') && options?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'version-1' }), { status: 201 })
    }
    return new Response('[]')
  })

  render(<PricingSettings />)
  fireEvent.click(screen.getAllByRole('tab')[1])
  const fee = screen.getByLabelText('Giá khối đầu (VND)') as HTMLInputElement
  await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo phiên bản giá' })).toBeEnabled())
  expect(fee).toHaveValue(0)
  fireEvent.change(fee, { target: { value: '' } })
  expect(fee).toHaveValue(null)
  fireEvent.change(fee, { target: { value: '015000' } })
  expect(fee).toHaveValue(15000)
  fireEvent.click(screen.getByRole('button', { name: 'Tạo phiên bản giá' }))

  await waitFor(() => {
    const request = fetch.mock.calls.find(([url, options]) => String(url).endsWith('/pricing/versions') && options?.method === 'POST')
    expect(request).toBeDefined()
    const body = JSON.parse(String(request?.[1]?.body))
    expect(body.rules[0]).toMatchObject({ customer_class_id: 'class-1', initial_fee: 15000 })
  })
})
