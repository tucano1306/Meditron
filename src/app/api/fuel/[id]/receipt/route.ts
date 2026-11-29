import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { extensionOf } from '@/lib/trip-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// GET - La foto del ticket de gasolina (solo la ve su dueño)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params

    const row = await prisma.fuelExpense.findFirst({
      where: { id, userId: authResult.user.id },
      select: { receipt: true, receiptMime: true, receiptSize: true },
    })
    // El tipo se guardó leyendo los primeros bytes de la imagen (nunca el del navegador)
    if (!row?.receipt || !row.receiptMime) {
      return NextResponse.json({ success: false, error: 'Foto no encontrada' }, { status: 404 })
    }
    return new NextResponse(new Uint8Array(row.receipt), {
      headers: {
        'Content-Type': row.receiptMime,
        'Content-Length': String(row.receiptSize),
        'Content-Disposition': `inline; filename="ticket-${id}.${extensionOf(row.receiptMime)}"`,
        // La foto no se cambia: solo se borra junto con el ticket
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('Error getting fuel receipt:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar la foto' }, { status: 500 })
  }
}
