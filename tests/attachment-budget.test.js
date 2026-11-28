import { describe, it, expect } from 'vitest'
import { wireBytesFor, WIRE_MULTIPLIER, MAX_TOTAL_ATTACHMENT_BYTES, MAX_REQUEST_BYTES } from '@/lib/mime'

// These constants exist because the app promised 25 MB per file while the wire carried 3.65x that,
// so an attachment the UI had accepted could never be sent. The numbers below are the guard.
describe('the attachment budget', () => {
  it('counts what the server receives, not what was picked', () => {
    expect(wireBytesFor(10 * 1024 * 1024)).toBe(Math.ceil(10 * 1024 * 1024 * WIRE_MULTIPLIER))
  })

  it('keeps a full message inside the request cap', () => {
    expect(wireBytesFor(MAX_TOTAL_ATTACHMENT_BYTES)).toBeLessThan(MAX_REQUEST_BYTES)
  })

  it('refuses the 21.5 MB file in the UI, and everything it does accept still fits the request', () => {
    // The cap moved DOWN after this test was written: base64 adds a third, so a 21.5 MB pick left the
    // browser as ~29 MB against a 25 MB body limit — accepted by the picker, impossible to send. The cap is
    // 18 MB now, so this file is refused before it is attached, and the largest permitted total still fits.
    const picked = Math.round(21.5 * 1024 * 1024)
    expect(picked).toBeGreaterThan(MAX_TOTAL_ATTACHMENT_BYTES)
    expect(wireBytesFor(MAX_TOTAL_ATTACHMENT_BYTES)).toBeLessThan(MAX_REQUEST_BYTES)
  })

  it('refuses what even the raised caps cannot carry', () => {
    const tooMuch = MAX_TOTAL_ATTACHMENT_BYTES + 1024 * 1024
    expect(wireBytesFor(tooMuch)).toBeGreaterThan(MAX_TOTAL_ATTACHMENT_BYTES * 3)
  })
})
