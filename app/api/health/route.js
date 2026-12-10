import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'paraclete-knowledge-desk',
    timestamp: new Date().toISOString(),
  });
}
