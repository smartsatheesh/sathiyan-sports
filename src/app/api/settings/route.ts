import { NextResponse } from 'next/server';
import { getClubSettings } from '@/app/lib/clubs.server';
import { tenantFromRequest } from '@/app/lib/tenant.server';
import { DEFAULT_SETTINGS } from '@/app/lib/pricing';

export const dynamic = 'force-dynamic';

// Public: prices, UPI details and WhatsApp number used by every page — for the club whose
// site this is (the middleware sets the tenant from the host name).
// The Money settings (who handles cash, the reserve cash figure, the ledger's categories) are
// not part of it: anyone could read them here once. The owner's pages get the whole document
// from /api/admin/settings (hooks/useSiteSettings asks there when the owner is signed in).
export async function GET(request: Request) {
  try {
    const { expenses: _ownerOnly, ...settings } = await getClubSettings(tenantFromRequest(request));
    return NextResponse.json({ success: true, settings }, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    });
  } catch (error) {
    console.error('Failed to load settings:', error);
    return NextResponse.json({ success: true, settings: DEFAULT_SETTINGS });
  }
}
