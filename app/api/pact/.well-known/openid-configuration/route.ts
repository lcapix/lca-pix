// GET /api/pact/.well-known/openid-configuration: where a partner system signs in (PACT v3 asks for it). Public.
import { NextResponse } from 'next/server'
import { ownBase } from '@/lib/suppliers/pact'
import { pactError } from '@/lib/suppliers/pact-http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const base = ownBase()
    return NextResponse.json({ issuer: base, token_endpoint: `${base}/auth/token`, grant_types_supported: ['client_credentials'], token_endpoint_auth_methods_supported: ['client_secret_basic'] })
  } catch (error) {
    return pactError(error)
  }
}
